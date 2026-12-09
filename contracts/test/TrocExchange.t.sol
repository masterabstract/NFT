// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {TrocExchange} from "../src/TrocExchange.sol";
import {MockCollection} from "../src/test/MockCollection.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ReentrantTaker, SmartWalletMaker, ReentrantWithdrawer, RejectingTreasury} from "./helpers/Attackers.sol";
import {MerkleTestLib as M} from "./helpers/Merkle.sol";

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

    // Ensembles de test (comme "tous les dragons Species=Ember", calcules par le site) :
    // EMBER {6, 7, 11, 13}, FROST {1, 2, 8}, MOSS {3, 4, 5, 9, 10, 12}
    uint256[] ember;
    uint256[] frost;
    uint256[] moss;
    bytes32 EMBER;
    bytes32 FROST;
    bytes32 MOSS;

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

        ember = [uint256(6), 7, 11, 13];
        frost = [uint256(1), 2, 8];
        moss = [uint256(3), 4, 5, 9, 10, 12];
        EMBER = M.root(ember);
        FROST = M.root(frost);
        MOSS = M.root(moss);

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

    // ------------------------------------------------------------------ helpers

    function _ids(uint256 a) internal pure returns (uint256[] memory r) {
        r = new uint256[](1);
        r[0] = a;
    }

    function _ids(uint256 a, uint256 b) internal pure returns (uint256[] memory r) {
        r = new uint256[](2);
        (r[0], r[1]) = (a, b);
    }

    function _ids(uint256 a, uint256 b, uint256 c) internal pure returns (uint256[] memory r) {
        r = new uint256[](3);
        (r[0], r[1], r[2]) = (a, b, c);
    }

    function _roots(bytes32 a) internal pure returns (bytes32[] memory r) {
        r = new bytes32[](1);
        r[0] = a;
    }

    function _roots(bytes32 a, bytes32 b) internal pure returns (bytes32[] memory r) {
        r = new bytes32[](2);
        (r[0], r[1]) = (a, b);
    }

    function _roots(bytes32 a, bytes32 b, bytes32 c) internal pure returns (bytes32[] memory r) {
        r = new bytes32[](3);
        (r[0], r[1], r[2]) = (a, b, c);
    }

    /// @dev Ensemble d'un seul dragon precis : la racine est sa feuille, la preuve est vide.
    function _exact(uint256 id) internal view returns (bytes32) {
        return ex.tokenLeaf(id);
    }

    function _offer(address maker, address taker, uint256[] memory give, bytes32[] memory want, uint256 mEth, uint256 tEth)
        internal
        view
        returns (TrocExchange.Offer memory)
    {
        return TrocExchange.Offer({
            collection: address(nft),
            maker: maker,
            taker: taker,
            makerTokenIds: give,
            wantRoots: want,
            makerEth: mEth,
            takerEth: tEth,
            expiry: block.timestamp + 1 days,
            nonce: ex.nonces(maker),
            salt: uint256(keccak256(abi.encode(maker, give, want, block.timestamp)))
        });
    }

    /// @dev Recalcul INDEPENDANT du digest EIP-712 (verifie la conformite du hachage du contrat).
    function _digest(TrocExchange.Offer memory o) internal view returns (bytes32) {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("TrocExchange"),
                keccak256("3"),
                block.chainid,
                address(ex)
            )
        );
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256(
                    "Offer(address collection,address maker,address taker,uint256[] makerTokenIds,bytes32[] wantRoots,uint256 makerEth,uint256 takerEth,uint256 expiry,uint256 nonce,uint256 salt)"
                ),
                o.collection,
                o.maker,
                o.taker,
                keccak256(abi.encodePacked(o.makerTokenIds)),
                keccak256(abi.encodePacked(o.wantRoots)),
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

    function _proofs1(bytes32[] memory a) internal pure returns (bytes32[][] memory p) {
        p = new bytes32[][](1);
        p[0] = a;
    }

    function _proofs2(bytes32[] memory a, bytes32[] memory b) internal pure returns (bytes32[][] memory p) {
        p = new bytes32[][](2);
        (p[0], p[1]) = (a, b);
    }

    function _proofs3(bytes32[] memory a, bytes32[] memory b, bytes32[] memory c) internal pure returns (bytes32[][] memory p) {
        p = new bytes32[][](3);
        (p[0], p[1], p[2]) = (a, b, c);
    }

    function _none() internal pure returns (bytes32[] memory) {
        return new bytes32[](0);
    }

    function _execOne(address who, TrocExchange.Offer memory o, bytes memory sig, uint256 id, bytes32[] memory proof, uint256 value)
        internal
    {
        vm.prank(who);
        ex.executeOffer{value: value}(o, sig, _ids(id), _proofs1(proof));
    }

    function _expectRevertOne(address who, TrocExchange.Offer memory o, bytes memory sig, uint256 id, bytes32[] memory proof, bytes memory err)
        internal
    {
        vm.prank(who);
        vm.expectRevert(err);
        ex.executeOffer{value: o.takerEth + FEE}(o, sig, _ids(id), _proofs1(proof));
    }

    // ------------------------------------------------------------------ hachage

    function test_DigestMatchesContract() public view {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1, 2), _roots(EMBER, _exact(9)), 0, 0.1 ether);
        assertEq(_digest(o), ex.offerDigest(o));
    }

    function test_TokenLeafFormat() public view {
        assertEq(ex.tokenLeaf(7), keccak256(bytes.concat(keccak256(abi.encode(uint256(7))))));
    }

    // ------------------------------------------------------------------ cas normaux

    function test_OneForOneByTrait() public {
        // Alice donne #1 contre n'importe quel Ember. Bob accepte avec #6.
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        uint256 bobBefore = bob.balance;
        _execOne(bob, o, _sign(alicePk, o), 6, M.proof(ember, 6), FEE);
        assertEq(nft.ownerOf(1), bob);
        assertEq(nft.ownerOf(6), alice);
        assertEq(bob.balance, bobBefore - FEE);
        assertEq(ex.accruedFees(), FEE);
        assertTrue(ex.isFilled(ex.hashOffer(o)));
    }

    function test_OneForOneExactDragon() public {
        // Alice demande precisement #9 : ensemble d'un seul dragon, preuve vide.
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(_exact(9)), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        _expectRevertOne(bob, o, sig, 10, _none(), abi.encodeWithSelector(TrocExchange.InvalidProof.selector, 0));
        _execOne(bob, o, sig, 9, _none(), FEE);
        assertEq(nft.ownerOf(9), alice);
    }

    function test_AnyHolderOfTheSetCanAccept() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        _execOne(carol, o, _sign(alicePk, o), 11, M.proof(ember, 11), FEE);
        assertEq(nft.ownerOf(1), carol);
        assertEq(nft.ownerOf(11), alice);
    }

    function test_TwoForOne() public {
        // Alice donne #1 et #2 contre un Ember.
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1, 2), _roots(EMBER), 0, 0);
        _execOne(bob, o, _sign(alicePk, o), 7, M.proof(ember, 7), FEE);
        assertEq(nft.ownerOf(1), bob);
        assertEq(nft.ownerOf(2), bob);
        assertEq(nft.ownerOf(7), alice);
        assertEq(ex.accruedFees(), FEE, "commission fixe par echange, pas par NFT");
    }

    function test_OneForThreeMixedCriteria() public {
        // Alice donne #1 contre : un Ember, un Moss, et precisement #8.
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER, MOSS, _exact(8)), 0, 0);
        vm.prank(bob);
        ex.executeOffer{value: FEE}(o, _sign(alicePk, o), _ids(6, 9, 8), _proofs3(M.proof(ember, 6), M.proof(moss, 9), _none()));
        assertEq(nft.ownerOf(1), bob);
        assertEq(nft.ownerOf(6), alice);
        assertEq(nft.ownerOf(9), alice);
        assertEq(nft.ownerOf(8), alice);
    }

    function test_TwoFromSameSet() public {
        // Alice demande deux Moss : Bob donne #9 et #10.
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(MOSS, MOSS), 0, 0);
        vm.prank(bob);
        ex.executeOffer{value: FEE}(o, _sign(alicePk, o), _ids(9, 10), _proofs2(M.proof(moss, 9), M.proof(moss, 10)));
        assertEq(nft.ownerOf(9), alice);
        assertEq(nft.ownerOf(10), alice);
    }

    function test_RevertSameDragonForTwoSlots() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(MOSS, MOSS), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = M.proof(moss, 9);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.DuplicateToken.selector, 9));
        ex.executeOffer{value: FEE}(o, sig, _ids(9, 9), _proofs2(p, p));
    }

    function test_SaleForEthOnly() public {
        // Aucun NFT demande : vente de #1 contre 0,5 ETH (1 % retenu).
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), new bytes32[](0), 0, 0.5 ether);
        uint256 aliceBefore = alice.balance;
        vm.prank(bob);
        ex.executeOffer{value: 0.5 ether + FEE}(o, _sign(alicePk, o), new uint256[](0), new bytes32[][](0));
        assertEq(nft.ownerOf(1), bob);
        assertEq(alice.balance, aliceBefore + 0.495 ether);
        assertEq(ex.accruedFees(), FEE + 0.005 ether);
    }

    function test_BuyOrderWithDeposit() public {
        // Aucun NFT donne : Alice achete n'importe quel Ember pour 0,3 ETH (pris sur son depot).
        vm.prank(alice);
        ex.deposit{value: 1 ether}();
        TrocExchange.Offer memory o = _offer(alice, address(0), new uint256[](0), _roots(EMBER), 0.3 ether, 0);
        uint256 bobBefore = bob.balance;
        _execOne(bob, o, _sign(alicePk, o), 7, M.proof(ember, 7), FEE);
        assertEq(nft.ownerOf(7), alice);
        assertEq(bob.balance, bobBefore + 0.297 ether - FEE);
        assertEq(ex.deposits(alice), 0.7 ether);
        assertEq(ex.accruedFees(), FEE + 0.003 ether);
        assertEq(address(ex).balance, 0.7 ether + FEE + 0.003 ether);
    }

    function test_SwapWithTakerEth() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0.5 ether);
        uint256 aliceBefore = alice.balance;
        _execOne(bob, o, _sign(alicePk, o), 6, M.proof(ember, 6), 0.5 ether + FEE);
        assertEq(alice.balance, aliceBefore + 0.495 ether);
        assertEq(ex.accruedFees(), FEE + 0.005 ether);
    }

    function test_CounterOfferReservedToOneWallet() public {
        TrocExchange.Offer memory o = _offer(bob, alice, _ids(6), _roots(FROST), 0, 0);
        bytes memory sig = _sign(bobPk, o);
        // Carol n'a pas de Frost, mais surtout n'est pas autorisee.
        _expectRevertOne(carol, o, sig, 2, M.proof(frost, 2), abi.encodeWithSelector(TrocExchange.TakerNotAllowed.selector));
        _execOne(alice, o, sig, 2, M.proof(frost, 2), FEE);
        assertEq(nft.ownerOf(2), bob);
        assertEq(nft.ownerOf(6), alice);
    }

    function test_EmitsEvent() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1, 2), _roots(EMBER), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.expectEmit(true, true, true, true);
        emit TrocExchange.OfferExecuted(ex.hashOffer(o), alice, bob, _ids(1, 2), _ids(6), 0, 0, FEE, 0);
        _execOne(bob, o, sig, 6, M.proof(ember, 6), FEE);
    }

    function test_IsInSetView() public view {
        assertTrue(ex.isInSet(EMBER, 6, M.proof(ember, 6)));
        assertFalse(ex.isInSet(EMBER, 8, M.proof(frost, 8)));
        assertFalse(ex.isInSet(bytes32(0), 6, _none()));
        assertTrue(ex.isInSet(_exact(5), 5, _none()));
    }

    function test_SmartWalletMakerERC1271() public {
        SmartWalletMaker w = new SmartWalletMaker(carol, ex);
        nft.mint(address(w), 1); // 13
        w.approveAll(nft);
        TrocExchange.Offer memory o = _offer(address(w), address(0), _ids(13), _roots(FROST), 0, 0.1 ether);
        _execOne(bob, o, _sign(carolPk, o), 8, M.proof(frost, 8), 0.1 ether + FEE);
        assertEq(nft.ownerOf(13), bob);
        assertEq(nft.ownerOf(8), address(w));
        assertEq(address(w).balance, 0.099 ether);
    }

    // ------------------------------------------------------------------ ensembles : rejets

    function test_RevertTokenNotInSet() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        _expectRevertOne(bob, o, _sign(alicePk, o), 8, M.proof(frost, 8), abi.encodeWithSelector(TrocExchange.InvalidProof.selector, 0));
    }

    function test_RevertProofForAnotherToken() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        _expectRevertOne(bob, o, _sign(alicePk, o), 9, M.proof(ember, 6), abi.encodeWithSelector(TrocExchange.InvalidProof.selector, 0));
    }

    function test_RevertWrongSlotOrder() public {
        // Les NFT doivent correspondre a leur emplacement : Moss puis Ember, pas l'inverse.
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER, MOSS), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.InvalidProof.selector, 0));
        ex.executeOffer{value: FEE}(o, sig, _ids(9, 6), _proofs2(M.proof(moss, 9), M.proof(ember, 6)));
    }

    function test_RevertProofTooLong() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        _expectRevertOne(bob, o, _sign(alicePk, o), 6, new bytes32[](33), abi.encodeWithSelector(TrocExchange.InvalidProof.selector, 0));
    }

    function test_RevertEmptyWantRoot() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(bytes32(0)), 0, 0);
        _expectRevertOne(bob, o, _sign(alicePk, o), 6, _none(), abi.encodeWithSelector(TrocExchange.EmptyWant.selector));
    }

    function test_RevertLengthMismatch() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER, MOSS), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.LengthMismatch.selector);
        ex.executeOffer{value: FEE}(o, sig, _ids(6), _proofs1(M.proof(ember, 6)));
    }

    function test_RevertTamperedWant() public {
        // Bob remplace l'ensemble demande par Moss (qu'il possede) : signature invalide.
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        o.wantRoots[0] = MOSS;
        _expectRevertOne(bob, o, sig, 9, M.proof(moss, 9), abi.encodeWithSelector(TrocExchange.InvalidSignature.selector));
    }

    function test_RevertRemovedWantSlot() public {
        // Retirer un emplacement demande (pour donner moins) invalide aussi la signature.
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER, MOSS), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        o.wantRoots = _roots(EMBER);
        _expectRevertOne(bob, o, sig, 6, M.proof(ember, 6), abi.encodeWithSelector(TrocExchange.InvalidSignature.selector));
    }

    function test_RevertTakerTokenIsMakerToken() public {
        // Alice donne #2 et demande un Frost : on ne peut pas "rendre" #2 a Alice.
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(2), _roots(FROST), 0, 0);
        _expectRevertOne(bob, o, _sign(alicePk, o), 2, M.proof(frost, 2), abi.encodeWithSelector(TrocExchange.DuplicateToken.selector, 2));
    }

    function test_RevertDuplicateMakerToken() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1, 1), _roots(EMBER), 0, 0);
        _expectRevertOne(bob, o, _sign(alicePk, o), 6, M.proof(ember, 6), abi.encodeWithSelector(TrocExchange.DuplicateToken.selector, 1));
    }

    function test_RevertEmptyTrade() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), new uint256[](0), new bytes32[](0), 0, 1 ether);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.EmptyTrade.selector);
        ex.executeOffer{value: 1 ether + FEE}(o, sig, new uint256[](0), new bytes32[][](0));
    }

    function test_RevertTooManyTokens() public {
        uint256[] memory give = new uint256[](11);
        for (uint256 i; i < 11; ++i) {
            give[i] = i + 1;
        }
        TrocExchange.Offer memory o = _offer(alice, address(0), give, _roots(EMBER), 0, 0);
        _expectRevertOne(bob, o, _sign(alicePk, o), 6, M.proof(ember, 6), abi.encodeWithSelector(TrocExchange.TooManyTokens.selector));
    }

    function test_TenForOneWorks() public {
        nft.mint(alice, 5); // 13..17
        uint256[] memory give = new uint256[](10);
        uint256[10] memory ids = [uint256(1), 2, 3, 4, 5, 13, 14, 15, 16, 17];
        for (uint256 i; i < 10; ++i) {
            give[i] = ids[i];
        }
        TrocExchange.Offer memory o = _offer(alice, address(0), give, _roots(_exact(6)), 0, 0);
        _execOne(bob, o, _sign(alicePk, o), 6, _none(), FEE);
        for (uint256 i; i < 10; ++i) {
            assertEq(nft.ownerOf(ids[i]), bob);
        }
    }

    // ------------------------------------------------------------------ regles generales : rejets

    function test_RevertWrongCollectionField() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        o.collection = address(otherNft);
        _expectRevertOne(bob, o, _sign(alicePk, o), 6, M.proof(ember, 6), abi.encodeWithSelector(TrocExchange.WrongCollection.selector));
    }

    function test_RevertExpired() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.warp(o.expiry + 1);
        _expectRevertOne(bob, o, sig, 6, M.proof(ember, 6), abi.encodeWithSelector(TrocExchange.OfferExpired.selector));
    }

    function test_ExpiryIsInclusive() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.warp(o.expiry);
        _execOne(bob, o, sig, 6, M.proof(ember, 6), FEE);
    }

    function test_RevertSignatureFromOtherKey() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        _expectRevertOne(bob, o, _sign(carolPk, o), 6, M.proof(ember, 6), abi.encodeWithSelector(TrocExchange.InvalidSignature.selector));
    }

    function test_RevertTamperedGive() public {
        // Bob essaie d'obtenir #3 en plus : signature invalide.
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        o.makerTokenIds = _ids(1, 3);
        _expectRevertOne(bob, o, sig, 6, M.proof(ember, 6), abi.encodeWithSelector(TrocExchange.InvalidSignature.selector));
    }

    function test_RevertTamperedEth() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 1 ether);
        bytes memory sig = _sign(alicePk, o);
        o.takerEth = 0;
        _expectRevertOne(bob, o, sig, 6, M.proof(ember, 6), abi.encodeWithSelector(TrocExchange.InvalidSignature.selector));
    }

    function test_RevertHighSMalleableSignature() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(alicePk, _digest(o));
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes memory sig2 = abi.encodePacked(r, bytes32(n - uint256(s)), v == 27 ? uint8(28) : uint8(27));
        _expectRevertOne(bob, o, sig2, 6, M.proof(ember, 6), abi.encodeWithSelector(TrocExchange.InvalidSignature.selector));
    }

    function test_RevertDoubleExecution() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        _execOne(bob, o, sig, 6, M.proof(ember, 6), FEE);
        vm.prank(bob);
        nft.transferFrom(bob, alice, 1);
        _expectRevertOne(bob, o, sig, 7, M.proof(ember, 7), abi.encodeWithSelector(TrocExchange.OfferAlreadyFilled.selector));
    }

    function test_RevertCrossChainReplay() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.chainId(1);
        _expectRevertOne(bob, o, sig, 6, M.proof(ember, 6), abi.encodeWithSelector(TrocExchange.InvalidSignature.selector));
    }

    function test_RevertOtherExchangeDeploymentReplay() public {
        TrocExchange ex2 = new TrocExchange(address(nft), treasury, owner);
        vm.prank(alice);
        nft.setApprovalForAll(address(ex2), true);
        vm.prank(bob);
        nft.setApprovalForAll(address(ex2), true);
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        bytes memory sig = _sign(alicePk, o); // signee pour ex
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSignature.selector);
        ex2.executeOffer{value: FEE}(o, sig, _ids(6), _proofs1(M.proof(ember, 6)));
    }

    function test_CancelOffer() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(alice);
        ex.cancelOffer(o);
        _expectRevertOne(bob, o, sig, 6, M.proof(ember, 6), abi.encodeWithSelector(TrocExchange.OfferIsCancelled.selector));
    }

    function test_RevertCancelByNonMaker() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.NotOfferMaker.selector);
        ex.cancelOffer(o);
    }

    function test_RevertCancelAfterFill() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        _execOne(bob, o, _sign(alicePk, o), 6, M.proof(ember, 6), FEE);
        vm.prank(alice);
        vm.expectRevert(TrocExchange.OfferAlreadyFilled.selector);
        ex.cancelOffer(o);
    }

    function test_CancelAllViaNonce() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(alice);
        ex.cancelAllOffers();
        _expectRevertOne(bob, o, sig, 6, M.proof(ember, 6), abi.encodeWithSelector(TrocExchange.InvalidNonce.selector));
    }

    function test_RevertMakerNoLongerOwnsOneOfHisTokens() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1, 2), _roots(EMBER), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(alice);
        nft.transferFrom(alice, carol, 2);
        _expectRevertOne(bob, o, sig, 6, M.proof(ember, 6), abi.encodeWithSelector(TrocExchange.NotTokenOwner.selector, 2, alice));
    }

    function test_RevertMakerNotApproved() public {
        vm.prank(alice);
        nft.setApprovalForAll(address(ex), false);
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        _expectRevertOne(bob, o, _sign(alicePk, o), 6, M.proof(ember, 6), abi.encodeWithSelector(TrocExchange.NotApproved.selector, 1, alice));
    }

    function test_RevertTakerNotApproved() public {
        vm.prank(bob);
        nft.setApprovalForAll(address(ex), false);
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        _expectRevertOne(bob, o, _sign(alicePk, o), 6, M.proof(ember, 6), abi.encodeWithSelector(TrocExchange.NotApproved.selector, 6, bob));
    }

    function test_SingleTokenApprovalsWork() public {
        // Le site n'autorise qu'un NFT a la fois (approve) : jamais toute la collection.
        vm.prank(alice);
        nft.setApprovalForAll(address(ex), false);
        vm.prank(bob);
        nft.setApprovalForAll(address(ex), false);
        vm.startPrank(alice);
        nft.approve(address(ex), 1);
        nft.approve(address(ex), 2);
        vm.stopPrank();
        vm.prank(bob);
        nft.approve(address(ex), 6);
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1, 2), _roots(EMBER), 0, 0);
        _execOne(bob, o, _sign(alicePk, o), 6, M.proof(ember, 6), FEE);
        assertEq(nft.ownerOf(2), bob);
        assertEq(nft.ownerOf(6), alice);
    }

    function test_RevertMakerCannotTakeOwnOffer() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(MOSS), 0, 0);
        _expectRevertOne(alice, o, _sign(alicePk, o), 3, M.proof(moss, 3), abi.encodeWithSelector(TrocExchange.MakerCannotTake.selector));
    }

    function test_RevertNoFee() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.IncorrectEthValue.selector, FEE, 0));
        ex.executeOffer(o, sig, _ids(6), _proofs1(M.proof(ember, 6)));
    }

    function test_RevertOverpayment() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.IncorrectEthValue.selector, FEE, 2 * FEE));
        ex.executeOffer{value: 2 * FEE}(o, sig, _ids(6), _proofs1(M.proof(ember, 6)));
    }

    function test_RevertInsufficientMakerDeposit() public {
        vm.prank(alice);
        ex.deposit{value: 0.1 ether}();
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0.5 ether, 0);
        _expectRevertOne(
            bob, o, _sign(alicePk, o), 6, M.proof(ember, 6), abi.encodeWithSelector(TrocExchange.InsufficientDeposit.selector, 0.5 ether, 0.1 ether)
        );
    }

    function test_RevertBothSidesEth() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0.1 ether, 0.2 ether);
        _expectRevertOne(bob, o, _sign(alicePk, o), 6, M.proof(ember, 6), abi.encodeWithSelector(TrocExchange.BothSidesEth.selector));
    }

    function test_RevertWhenPaused_CancelAndWithdrawStillWork() public {
        vm.prank(alice);
        ex.deposit{value: 1 ether}();
        vm.prank(owner);
        ex.pause();
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        _expectRevertOne(bob, o, _sign(alicePk, o), 6, M.proof(ember, 6), abi.encodeWithSelector(Pausable.EnforcedPause.selector));
        vm.startPrank(alice);
        ex.cancelOffer(o);
        ex.withdraw(1 ether);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ atomicite et attaques

    function test_AtomicRevertIfLastTransferFails() public {
        // Le 2e dragon demande n'est pas autorise : rien ne bouge, ni le dragon d'Alice ni le 1er de Bob.
        vm.prank(bob);
        nft.setApprovalForAll(address(ex), false);
        vm.prank(bob);
        nft.approve(address(ex), 6);
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER, MOSS), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.NotApproved.selector, 9, bob));
        ex.executeOffer{value: FEE}(o, sig, _ids(6, 9), _proofs2(M.proof(ember, 6), M.proof(moss, 9)));
        assertEq(nft.ownerOf(1), alice);
        assertEq(nft.ownerOf(6), bob);
    }

    function test_AtomicRevertIfMakerRejectsEth() public {
        SmartWalletMaker w = new SmartWalletMaker(carol, ex);
        nft.mint(address(w), 1); // 13
        w.approveAll(nft);
        w.setRejectEth(true);
        TrocExchange.Offer memory o = _offer(address(w), address(0), _ids(13), _roots(FROST), 0, 0.1 ether);
        _expectRevertOne(bob, o, _sign(carolPk, o), 8, M.proof(frost, 8), abi.encodeWithSelector(TrocExchange.EthTransferFailed.selector));
        assertEq(nft.ownerOf(13), address(w));
        assertEq(nft.ownerOf(8), bob);
    }

    function test_ReentrancyFromTakerReceiverIsBlocked() public {
        ReentrantTaker atk = new ReentrantTaker(ex);
        nft.mint(address(atk), 1); // 13 (Ember)
        atk.approveAll(nft);
        vm.deal(address(atk), 1 ether);
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        atk.attack{value: FEE}(o, sig, _ids(13), _proofs1(M.proof(ember, 13)));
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
        TrocExchange.Offer memory o = _offer(address(w), address(0), _ids(13), _roots(FROST), 0, 0.2 ether);
        _execOne(bob, o, _sign(carolPk, o), 8, M.proof(frost, 8), 0.2 ether + FEE);
        assertFalse(w.reentrySucceeded());
        assertEq(ex.deposits(address(w)), 1 ether);
    }

    function test_ReentrancyOnWithdrawIsBlocked() public {
        ReentrantWithdrawer atk = new ReentrantWithdrawer(ex);
        vm.deal(address(this), 1 ether);
        vm.expectRevert(TrocExchange.EthTransferFailed.selector);
        atk.go{value: 1 ether}();
    }

    // ------------------------------------------------------------------ administration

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
        assertEq(ex.owner(), owner);
        vm.prank(newOwner);
        ex.acceptOwnership();
        assertEq(ex.owner(), newOwner);
    }

    function test_RejectingTreasuryDoesNotBlockTrades() public {
        RejectingTreasury bad = new RejectingTreasury();
        vm.prank(owner);
        ex.setTreasury(address(bad));
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        _execOne(bob, o, _sign(alicePk, o), 6, M.proof(ember, 6), FEE);
        vm.expectRevert(TrocExchange.EthTransferFailed.selector);
        ex.withdrawFees();
        assertEq(ex.accruedFees(), FEE);
    }

    function test_WithdrawFeesToTreasury() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        _execOne(bob, o, _sign(alicePk, o), 6, M.proof(ember, 6), FEE);
        vm.prank(carol);
        ex.withdrawFees();
        assertEq(treasury.balance, FEE);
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

    function test_DepositWithdraw() public {
        vm.startPrank(alice);
        ex.deposit{value: 1 ether}();
        ex.withdraw(0.4 ether);
        assertEq(ex.deposits(alice), 0.6 ether);
        vm.expectRevert(TrocExchange.ZeroAmount.selector);
        ex.withdraw(0);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.InsufficientDeposit.selector, 1 ether, 0.6 ether));
        ex.withdraw(1 ether);
        vm.stopPrank();
    }

    function test_ConstructorChecks() public {
        vm.expectRevert(TrocExchange.ZeroAddress.selector);
        new TrocExchange(address(0), treasury, owner);
        vm.expectRevert(TrocExchange.NotERC721.selector);
        new TrocExchange(makeAddr("eoa"), treasury, owner);
        vm.expectRevert(TrocExchange.NotERC721.selector);
        new TrocExchange(address(ex), treasury, owner);
    }

    function test_EthFeeIsOnePercentRoundedDown() public view {
        assertEq(ex.ETH_FEE_BPS(), 100);
        assertEq(ex.ethFeeOf(1 ether), 0.01 ether);
        assertEq(ex.ethFeeOf(0.05 ether), 0.0005 ether);
        assertEq(ex.ethFeeOf(99), 0);
        assertEq(ex.ethFeeOf(0), 0);
    }

    // ------------------------------------------------------------------ fuzz

    function testFuzz_FeesAreExact(uint96 takerEth, uint96 makerEth, bool makerPays) public {
        uint256 tEth = makerPays ? 0 : uint256(takerEth) % 5 ether;
        uint256 mEth = makerPays ? uint256(makerEth) % 5 ether : 0;
        if (mEth > 0) {
            vm.prank(alice);
            ex.deposit{value: mEth}();
        }
        uint256 aliceBefore = alice.balance;
        uint256 bobBefore = bob.balance;
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), mEth, tEth);
        _execOne(bob, o, _sign(alicePk, o), 6, M.proof(ember, 6), tEth + FEE);
        uint256 ethFee = (tEth + mEth) / 100;
        assertEq(ex.accruedFees(), FEE + ethFee);
        assertEq(alice.balance, aliceBefore + tEth - (tEth > 0 ? ethFee : 0));
        assertEq(bob.balance, bobBefore - tEth - FEE + mEth - (mEth > 0 ? ethFee : 0));
        assertEq(address(ex).balance, ex.deposits(alice) + ex.accruedFees());
    }

    function testFuzz_OnlySetMembersAccepted(uint256 tokenId) public {
        tokenId = bound(tokenId, 6, 12); // dragons de Bob et Carol
        bool isEmber = tokenId == 6 || tokenId == 7 || tokenId == 11;
        address holder = nft.ownerOf(tokenId);
        TrocExchange.Offer memory o = _offer(alice, address(0), _ids(1), _roots(EMBER), 0, 0);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = isEmber ? M.proof(ember, tokenId) : (tokenId == 8 ? M.proof(frost, tokenId) : M.proof(moss, tokenId));
        vm.prank(holder);
        if (!isEmber) vm.expectRevert(abi.encodeWithSelector(TrocExchange.InvalidProof.selector, 0));
        ex.executeOffer{value: FEE}(o, sig, _ids(tokenId), _proofs1(p));
    }
}
