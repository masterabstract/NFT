// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {TrocExchange} from "../src/TrocExchange.sol";
import {MockCollection} from "../src/test/MockCollection.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {
    ReentrantTaker, SmartWalletMaker, ReentrantWithdrawer, RejectingTreasury
} from "./helpers/Attackers.sol";

contract TrocExchangeTest is Test {
    TrocExchange ex;
    MockCollection nft;
    MockCollection otherNft;

    address owner = makeAddr("owner");
    address treasury = makeAddr("treasury");
    uint256 alicePk = 0xA11CE;
    uint256 bobPk = 0xB0B;
    uint256 carolPk = 0xCA201;
    address alice;
    address bob;
    address carol;

    uint256 constant FEE = 0.001 ether;

    function setUp() public {
        alice = vm.addr(alicePk);
        bob = vm.addr(bobPk);
        carol = vm.addr(carolPk);

        nft = new MockCollection("ipfs://test/");
        otherNft = new MockCollection("ipfs://other/");
        ex = new TrocExchange(address(nft), treasury, owner);

        nft.mint(alice, 5); // 1..5
        nft.mint(bob, 5); // 6..10
        nft.mint(carol, 2); // 11..12
        otherNft.mint(alice, 1);

        vm.deal(alice, 10 ether);
        vm.deal(bob, 10 ether);
        vm.deal(carol, 10 ether);

        vm.prank(alice);
        nft.setApprovalForAll(address(ex), true);
        vm.prank(bob);
        nft.setApprovalForAll(address(ex), true);
        vm.prank(carol);
        nft.setApprovalForAll(address(ex), true);
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    function _ids(uint256 a) internal pure returns (uint256[] memory r) {
        r = new uint256[](1);
        r[0] = a;
    }

    function _ids(uint256 a, uint256 b) internal pure returns (uint256[] memory r) {
        r = new uint256[](2);
        r[0] = a;
        r[1] = b;
    }

    function _offer(address maker, address taker, uint256[] memory m, uint256[] memory t, uint256 mEth, uint256 tEth)
        internal
        view
        returns (TrocExchange.Offer memory o)
    {
        o = TrocExchange.Offer({
            collection: address(nft),
            maker: maker,
            taker: taker,
            makerTokenIds: m,
            takerTokenIds: t,
            makerEth: mEth,
            takerEth: tEth,
            expiry: block.timestamp + 1 days,
            nonce: ex.nonces(maker),
            salt: uint256(keccak256(abi.encode(maker, m, t, block.timestamp)))
        });
    }

    /// @dev Recalcul INDEPENDANT du digest EIP-712 (ne reutilise pas le contrat),
    ///      pour verifier que le hachage du contrat respecte bien la norme.
    function _digest(TrocExchange.Offer memory o) internal view returns (bytes32) {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("TrocExchange"),
                keccak256("1"),
                block.chainid,
                address(ex)
            )
        );
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256(
                    "Offer(address collection,address maker,address taker,uint256[] makerTokenIds,uint256[] takerTokenIds,uint256 makerEth,uint256 takerEth,uint256 expiry,uint256 nonce,uint256 salt)"
                ),
                o.collection,
                o.maker,
                o.taker,
                keccak256(abi.encodePacked(o.makerTokenIds)),
                keccak256(abi.encodePacked(o.takerTokenIds)),
                o.makerEth,
                o.takerEth,
                o.expiry,
                o.nonce,
                o.salt
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", domain, structHash));
    }

    function _sign(uint256 pk, TrocExchange.Offer memory o) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, _digest(o));
        return abi.encodePacked(r, s, v);
    }

    // ------------------------------------------------------------------
    // Cas normaux
    // ------------------------------------------------------------------

    function test_DigestMatchesContract() public view {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        assertEq(_digest(o), ex.offerDigest(o));
    }

    function test_Swap1for1() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        bytes memory sig = _sign(alicePk, o);

        uint256 bobBefore = bob.balance;
        vm.prank(bob);
        bytes32 h = ex.executeOffer{value: FEE}(o, sig);

        assertEq(nft.ownerOf(1), bob);
        assertEq(nft.ownerOf(6), alice);
        assertEq(bob.balance, bobBefore - FEE);
        assertEq(ex.accruedFees(), FEE);
        assertTrue(ex.isFilled(h));
        assertEq(address(ex).balance, FEE);
    }

    function test_SwapManyForMany() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1, 2), _ids(6, 7), 0, 0);
        vm.prank(bob);
        ex.executeOffer{value: FEE}(o, _sign(alicePk, o));
        assertEq(nft.ownerOf(1), bob);
        assertEq(nft.ownerOf(2), bob);
        assertEq(nft.ownerOf(6), alice);
        assertEq(nft.ownerOf(7), alice);
    }

    function test_SwapWithTakerEth() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0.5 ether);
        uint256 aliceBefore = alice.balance;
        uint256 bobBefore = bob.balance;
        vm.prank(bob);
        ex.executeOffer{value: 0.5 ether + FEE}(o, _sign(alicePk, o));
        assertEq(alice.balance, aliceBefore + 0.5 ether);
        assertEq(bob.balance, bobBefore - 0.5 ether - FEE);
        assertEq(ex.accruedFees(), FEE, "commission fixe, pas de pourcentage");
    }

    function test_SwapWithMakerEthFromDeposit() public {
        vm.prank(alice);
        ex.deposit{value: 1 ether}();
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0.3 ether, 0);
        uint256 bobBefore = bob.balance;
        vm.prank(bob);
        ex.executeOffer{value: FEE}(o, _sign(alicePk, o));
        assertEq(bob.balance, bobBefore + 0.3 ether - FEE);
        assertEq(ex.deposits(alice), 0.7 ether);
        assertEq(ex.accruedFees(), FEE);
        assertEq(address(ex).balance, 0.7 ether + FEE);
    }

    function test_OpenOfferAnyCurrentOwner() public {
        // Taker = 0 : celui qui detient le NFT demande au moment de l'execution.
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _ids(11), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(carol);
        ex.executeOffer{value: FEE}(o, sig);
        assertEq(nft.ownerOf(1), carol);
        assertEq(nft.ownerOf(11), alice);
    }

    function test_SingleTokenApprovalWorks() public {
        vm.prank(alice);
        nft.setApprovalForAll(address(ex), false);
        vm.prank(alice);
        nft.approve(address(ex), 1);
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        vm.prank(bob);
        ex.executeOffer{value: FEE}(o, _sign(alicePk, o));
        assertEq(nft.ownerOf(1), bob);
    }

    function test_EmitsEvent() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        bytes32 h = ex.hashOffer(o);
        vm.expectEmit(true, true, true, true);
        emit TrocExchange.OfferExecuted(h, alice, bob, _ids(1), _ids(6), 0, 0, FEE);
        vm.prank(bob);
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_WithdrawFeesToTreasury() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        vm.prank(bob);
        ex.executeOffer{value: FEE}(o, _sign(alicePk, o));
        TrocExchange.Offer memory o2 = _offer(carol, bob, _ids(11), _ids(7), 0, 0);
        vm.prank(bob);
        ex.executeOffer{value: FEE}(o2, _sign(carolPk, o2));

        vm.prank(carol); // n'importe qui peut declencher, l'argent va a la tresorerie
        ex.withdrawFees();
        assertEq(treasury.balance, 2 * FEE);
        assertEq(ex.accruedFees(), 0);
    }

    function test_DepositWithdraw() public {
        vm.startPrank(alice);
        ex.deposit{value: 1 ether}();
        ex.withdraw(0.4 ether);
        assertEq(ex.deposits(alice), 0.6 ether);
        ex.withdraw(0.6 ether);
        vm.stopPrank();
        assertEq(ex.deposits(alice), 0);
        assertEq(alice.balance, 10 ether);
    }

    function test_SmartWalletMakerERC1271() public {
        SmartWalletMaker w = new SmartWalletMaker(carol, ex);
        nft.mint(address(w), 1); // id 13
        w.approveAll(nft);
        TrocExchange.Offer memory o = _offer(address(w), bob, _ids(13), _ids(6), 0, 0.1 ether);
        vm.prank(bob);
        ex.executeOffer{value: 0.1 ether + FEE}(o, _sign(carolPk, o));
        assertEq(nft.ownerOf(13), bob);
        assertEq(nft.ownerOf(6), address(w));
        assertEq(address(w).balance, 0.1 ether);
    }

    // ------------------------------------------------------------------
    // Regles metier : rejets
    // ------------------------------------------------------------------

    function test_RevertWrongCollectionField() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        o.collection = address(otherNft);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.WrongCollection.selector);
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_RevertExpired() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.warp(o.expiry + 1);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.OfferExpired.selector);
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_ExpiryIsInclusive() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.warp(o.expiry);
        vm.prank(bob);
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_RevertSignatureFromOtherKey() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        bytes memory sig = _sign(carolPk, o);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSignature.selector);
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_RevertTamperedOffer() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        o.takerTokenIds = _ids(7); // le taker essaie de changer ce qu'il donne
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSignature.selector);
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_RevertTamperedEth() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 1 ether);
        bytes memory sig = _sign(alicePk, o);
        o.takerEth = 0; // le taker essaie de ne pas payer
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSignature.selector);
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_RevertGarbageSignature() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSignature.selector);
        ex.executeOffer{value: FEE}(o, hex"1234");
    }

    function test_RevertHighSMalleableSignature() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(alicePk, _digest(o));
        // Signature "miroir" (s' = n - s, v inverse) : valide mathematiquement, refusee par OZ.
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes32 s2 = bytes32(n - uint256(s));
        uint8 v2 = v == 27 ? 28 : 27;
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSignature.selector);
        ex.executeOffer{value: FEE}(o, abi.encodePacked(r, s2, v2));
    }

    function test_RevertDoubleExecution() public {
        // Alice donne 1 contre 6 ; apres l'echange, Bob rend le 6... non : Bob recoit 1.
        // On rend la situation re-executable (memes proprietaires) pour prouver que
        // seule la marque "isFilled" bloque le rejeu.
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        ex.executeOffer{value: FEE}(o, sig);
        // On remet les NFT comme avant
        vm.prank(bob);
        nft.transferFrom(bob, alice, 1);
        vm.prank(alice);
        nft.transferFrom(alice, bob, 6);

        vm.prank(bob);
        vm.expectRevert(TrocExchange.OfferAlreadyFilled.selector);
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_RevertCrossChainReplay() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        bytes memory sig = _sign(alicePk, o); // signee pour la chaine courante
        vm.chainId(1); // Mainnet
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSignature.selector);
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_RevertOtherExchangeDeploymentReplay() public {
        TrocExchange ex2 = new TrocExchange(address(nft), treasury, owner);
        vm.prank(alice);
        nft.setApprovalForAll(address(ex2), true);
        vm.prank(bob);
        nft.setApprovalForAll(address(ex2), true);
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        bytes memory sig = _sign(alicePk, o); // signee pour ex
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSignature.selector);
        ex2.executeOffer{value: FEE}(o, sig);
    }

    function test_CancelOffer() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(alice);
        ex.cancelOffer(o);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.OfferIsCancelled.selector);
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_RevertCancelByNonMaker() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.NotOfferMaker.selector);
        ex.cancelOffer(o);
    }

    function test_RevertCancelAfterFill() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        vm.prank(bob);
        ex.executeOffer{value: FEE}(o, _sign(alicePk, o));
        vm.prank(alice);
        vm.expectRevert(TrocExchange.OfferAlreadyFilled.selector);
        ex.cancelOffer(o);
    }

    function test_CancelAllViaNonce() public {
        TrocExchange.Offer memory o1 = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        TrocExchange.Offer memory o2 = _offer(alice, bob, _ids(2), _ids(7), 0, 0);
        bytes memory s1 = _sign(alicePk, o1);
        bytes memory s2 = _sign(alicePk, o2);
        vm.prank(alice);
        ex.cancelAllOffers();
        assertEq(ex.nonces(alice), 1);
        vm.startPrank(bob);
        vm.expectRevert(TrocExchange.InvalidNonce.selector);
        ex.executeOffer{value: FEE}(o1, s1);
        vm.expectRevert(TrocExchange.InvalidNonce.selector);
        ex.executeOffer{value: FEE}(o2, s2);
        vm.stopPrank();
    }

    function test_RevertMakerNoLongerOwner() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(alice);
        nft.transferFrom(alice, carol, 1);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.NotTokenOwner.selector, 1, alice));
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_RevertTakerNotOwner() public {
        // Alice demande le 11 (a Carol) mais c'est Bob qui tente d'executer en offre ouverte
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _ids(11), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.NotTokenOwner.selector, 11, bob));
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_RevertMakerNotApproved() public {
        vm.prank(alice);
        nft.setApprovalForAll(address(ex), false);
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.NotApproved.selector, 1, alice));
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_RevertTakerNotApproved() public {
        vm.prank(bob);
        nft.setApprovalForAll(address(ex), false);
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.NotApproved.selector, 6, bob));
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_RevertWrongTaker() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(11), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(carol); // detient le 11 mais l'offre est reservee a Bob
        vm.expectRevert(TrocExchange.TakerNotAllowed.selector);
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_RevertMakerCannotTakeOwnOffer() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _ids(2), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(alice);
        vm.expectRevert(TrocExchange.MakerCannotTake.selector);
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_RevertNoFee() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.IncorrectEthValue.selector, FEE, 0));
        ex.executeOffer(o, sig);
    }

    function test_RevertOverpayment() public {
        // Pas de surplus silencieux : la valeur doit etre EXACTE.
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.IncorrectEthValue.selector, FEE, 2 * FEE));
        ex.executeOffer{value: 2 * FEE}(o, sig);
    }

    function test_RevertUnderpaidCompensation() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 1 ether);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.IncorrectEthValue.selector, 1 ether + FEE, 1 ether));
        ex.executeOffer{value: 1 ether}(o, sig);
    }

    function test_RevertInsufficientMakerDeposit() public {
        vm.prank(alice);
        ex.deposit{value: 0.1 ether}();
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0.5 ether, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.InsufficientDeposit.selector, 0.5 ether, 0.1 ether));
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_RevertMakerWithdrewDepositBeforeExecution() public {
        vm.prank(alice);
        ex.deposit{value: 0.5 ether}();
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0.5 ether, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(alice);
        ex.withdraw(0.5 ether);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.InsufficientDeposit.selector, 0.5 ether, 0));
        ex.executeOffer{value: FEE}(o, sig);
        assertEq(nft.ownerOf(1), alice, "rien n'a bouge");
    }

    function test_RevertEmptySides() public {
        uint256[] memory empty = new uint256[](0);
        TrocExchange.Offer memory o = _offer(alice, bob, empty, _ids(6), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.EmptySide.selector);
        ex.executeOffer{value: FEE}(o, sig);

        o = _offer(alice, bob, _ids(1), empty, 0, 1 ether);
        sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.EmptySide.selector);
        ex.executeOffer{value: 1 ether + FEE}(o, sig);
    }

    function test_RevertTooManyTokens() public {
        uint256[] memory many = new uint256[](21);
        for (uint256 i; i < 21; ++i) {
            many[i] = 100 + i;
        }
        TrocExchange.Offer memory o = _offer(alice, bob, many, _ids(6), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.TooManyTokens.selector);
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_RevertDuplicateIds() public {
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1, 1), _ids(6), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.DuplicateTokenId.selector, 1));
        ex.executeOffer{value: FEE}(o, sig);
    }

    function test_RevertBothSidesEth() public {
        vm.prank(alice);
        ex.deposit{value: 1 ether}();
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0.1 ether, 0.2 ether);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.BothSidesEth.selector);
        ex.executeOffer{value: 0.2 ether + FEE}(o, sig);
    }

    function test_RevertWhenPaused_CancelAndWithdrawStillWork() public {
        vm.prank(alice);
        ex.deposit{value: 1 ether}();
        vm.prank(owner);
        ex.pause();

        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        ex.executeOffer{value: FEE}(o, sig);

        // Les utilisateurs gardent le controle de leurs fonds et de leurs offres.
        vm.startPrank(alice);
        ex.cancelOffer(o);
        ex.withdraw(1 ether);
        vm.stopPrank();

        vm.prank(owner);
        ex.unpause();
    }

    // ------------------------------------------------------------------
    // Atomicite
    // ------------------------------------------------------------------

    function test_AtomicRevertIfOneTakerTokenFails() public {
        // Bob a approuve le 6 mais plus le 7 : AUCUN transfert ne doit avoir lieu.
        vm.startPrank(bob);
        nft.setApprovalForAll(address(ex), false);
        nft.approve(address(ex), 6);
        vm.stopPrank();
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1, 2), _ids(6, 7), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.NotApproved.selector, 7, bob));
        ex.executeOffer{value: FEE}(o, sig);
        assertEq(nft.ownerOf(1), alice);
        assertEq(nft.ownerOf(2), alice);
        assertEq(nft.ownerOf(6), bob);
        assertEq(nft.ownerOf(7), bob);
        assertEq(ex.accruedFees(), 0);
    }

    function test_AtomicRevertIfMakerRejectsEth() public {
        SmartWalletMaker w = new SmartWalletMaker(carol, ex);
        nft.mint(address(w), 1); // 13
        w.approveAll(nft);
        w.setRejectEth(true);
        TrocExchange.Offer memory o = _offer(address(w), bob, _ids(13), _ids(6), 0, 0.1 ether);
        bytes memory sig = _sign(carolPk, o);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.EthTransferFailed.selector);
        ex.executeOffer{value: 0.1 ether + FEE}(o, sig);
        assertEq(nft.ownerOf(13), address(w), "NFT du maker non transfere");
        assertEq(nft.ownerOf(6), bob, "NFT du taker non transfere");
        assertFalse(ex.isFilled(ex.hashOffer(o)));
    }

    // ------------------------------------------------------------------
    // Attaques par reentrance
    // ------------------------------------------------------------------

    function test_ReentrancyFromTakerReceiverIsBlocked() public {
        ReentrantTaker atk = new ReentrantTaker(ex);
        nft.mint(address(atk), 1); // 13
        atk.approveAll(nft);
        vm.deal(address(atk), 1 ether);

        TrocExchange.Offer memory o = _offer(alice, address(atk), _ids(1), _ids(13), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        atk.attack{value: FEE}(o, sig);

        assertTrue(atk.reentryAttempted());
        assertFalse(atk.reentrySucceeded());
        assertEq(bytes4(atk.reentryError()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        assertEq(ex.accruedFees(), FEE, "une seule execution");
    }

    function test_ReentrancyFromMakerEthReceiverIsBlocked() public {
        SmartWalletMaker w = new SmartWalletMaker(carol, ex);
        nft.mint(address(w), 1); // 13
        w.approveAll(nft);
        w.depositToExchange{value: 1 ether}();
        w.setTryReenter(true);
        TrocExchange.Offer memory o = _offer(address(w), bob, _ids(13), _ids(6), 0, 0.2 ether);
        vm.prank(bob);
        ex.executeOffer{value: 0.2 ether + FEE}(o, _sign(carolPk, o));
        assertFalse(w.reentrySucceeded());
        assertEq(ex.deposits(address(w)), 1 ether);
    }

    function test_ReentrancyOnWithdrawIsBlocked() public {
        ReentrantWithdrawer atk = new ReentrantWithdrawer(ex);
        vm.deal(address(this), 1 ether);
        vm.expectRevert(TrocExchange.EthTransferFailed.selector);
        atk.go{value: 1 ether}();
        assertEq(address(ex).balance, 0);
    }

    // ------------------------------------------------------------------
    // Administration
    // ------------------------------------------------------------------

    function test_SetTreasuryOnlyOwner() public {
        address newT = makeAddr("newTreasury");
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        ex.setTreasury(newT);

        vm.prank(owner);
        vm.expectRevert(TrocExchange.ZeroAddress.selector);
        ex.setTreasury(address(0));

        vm.prank(owner);
        ex.setTreasury(newT);
        assertEq(ex.treasury(), newT);
    }

    function test_PauseOnlyOwner() public {
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        ex.pause();
    }

    function test_OwnershipTransferIsTwoStep() public {
        address newOwner = makeAddr("newOwner");
        vm.prank(owner);
        ex.transferOwnership(newOwner);
        assertEq(ex.owner(), owner, "pas encore transfere");
        vm.prank(newOwner);
        ex.acceptOwnership();
        assertEq(ex.owner(), newOwner);
    }

    function test_RejectingTreasuryDoesNotBlockTrades() public {
        RejectingTreasury bad = new RejectingTreasury();
        vm.prank(owner);
        ex.setTreasury(address(bad));
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        vm.prank(bob);
        ex.executeOffer{value: FEE}(o, _sign(alicePk, o));
        vm.expectRevert(TrocExchange.EthTransferFailed.selector);
        ex.withdrawFees();
        assertEq(ex.accruedFees(), FEE, "commissions conservees");
    }

    function test_OwnerCannotTouchUserDeposits() public {
        vm.prank(alice);
        ex.deposit{value: 1 ether}();
        vm.prank(owner);
        vm.expectRevert(TrocExchange.NothingToWithdraw.selector);
        ex.withdrawFees();
        assertEq(ex.deposits(alice), 1 ether);
    }

    function test_RevertDirectEth() public {
        vm.prank(alice);
        (bool ok,) = address(ex).call{value: 1 ether}("");
        assertFalse(ok);
    }

    function test_RevertZeroAmounts() public {
        vm.startPrank(alice);
        vm.expectRevert(TrocExchange.ZeroAmount.selector);
        ex.deposit{value: 0}();
        vm.expectRevert(TrocExchange.ZeroAmount.selector);
        ex.withdraw(0);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.InsufficientDeposit.selector, 1, 0));
        ex.withdraw(1);
        vm.stopPrank();
    }

    function test_ConstructorRejectsNonErc721() public {
        vm.expectRevert(TrocExchange.NotERC721.selector);
        new TrocExchange(makeAddr("eoa"), treasury, owner); // adresse sans code
        vm.expectRevert(TrocExchange.NotERC721.selector);
        new TrocExchange(address(ex), treasury, owner); // contrat qui n'est pas un ERC-721
    }

    function test_ConstructorRejectsZero() public {
        vm.expectRevert(TrocExchange.ZeroAddress.selector);
        new TrocExchange(address(0), treasury, owner);
        vm.expectRevert(TrocExchange.ZeroAddress.selector);
        new TrocExchange(address(nft), address(0), owner);
    }

    // ------------------------------------------------------------------
    // Fuzz : commission toujours exactement 0,001 ETH, quelle que soit la compensation
    // ------------------------------------------------------------------

    function testFuzz_FeeIsAlwaysFixed(uint96 takerEth, uint96 makerEth, bool makerPays) public {
        uint256 tEth = makerPays ? 0 : uint256(takerEth) % 5 ether;
        uint256 mEth = makerPays ? uint256(makerEth) % 5 ether : 0;
        if (mEth > 0) {
            vm.prank(alice);
            ex.deposit{value: mEth}();
        }
        uint256 aliceBefore = alice.balance;
        uint256 bobBefore = bob.balance;

        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), mEth, tEth);
        vm.prank(bob);
        ex.executeOffer{value: tEth + FEE}(o, _sign(alicePk, o));

        assertEq(ex.accruedFees(), FEE);
        assertEq(alice.balance, aliceBefore + tEth);
        assertEq(bob.balance, bobBefore - tEth - FEE + mEth);
        // Invariant comptable : le contrat ne detient que depots + commissions.
        assertEq(address(ex).balance, ex.deposits(alice) + ex.accruedFees());
    }

    function testFuzz_RandomSignerNeverAccepted(uint256 pk) public {
        pk = bound(pk, 1, 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364140);
        vm.assume(pk != alicePk);
        TrocExchange.Offer memory o = _offer(alice, bob, _ids(1), _ids(6), 0, 0);
        bytes memory sig = _sign(pk, o);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSignature.selector);
        ex.executeOffer{value: FEE}(o, sig);
    }
}
