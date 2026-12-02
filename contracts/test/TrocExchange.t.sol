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

    // Especes de test : Frost {1,2,8}, Ember {6,7,11,13}, Moss {3,4,5,9,10,12}
    uint256[] frost;
    uint256[] ember;
    uint256[] moss;
    bytes32 FROST;
    bytes32 EMBER;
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

        frost = [uint256(1), 2, 8];
        ember = [uint256(6), 7, 11, 13];
        moss = [uint256(3), 4, 5, 9, 10, 12];
        FROST = M.root(frost);
        EMBER = M.root(ember);
        MOSS = M.root(moss);
        _register(FROST, "Frost", 3);
        _register(EMBER, "Ember", 4);
        _register(MOSS, "Moss", 6);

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

    function _register(bytes32 root, string memory label, uint256 count) internal {
        bytes32[] memory r = new bytes32[](1);
        r[0] = root;
        string[] memory l = new string[](1);
        l[0] = label;
        uint256[] memory c = new uint256[](1);
        c[0] = count;
        vm.prank(owner);
        ex.registerSpecies(r, l, c);
    }

    function _offer(address maker, address taker, uint256 makerTokenId, bytes32 root, uint256 mEth, uint256 tEth)
        internal
        view
        returns (TrocExchange.Offer memory)
    {
        return TrocExchange.Offer({
            collection: address(nft),
            maker: maker,
            taker: taker,
            makerTokenId: makerTokenId,
            speciesRoot: root,
            makerEth: mEth,
            takerEth: tEth,
            expiry: block.timestamp + 1 days,
            nonce: ex.nonces(maker),
            salt: uint256(keccak256(abi.encode(maker, makerTokenId, root, block.timestamp)))
        });
    }

    /// @dev Recalcul INDEPENDANT du digest EIP-712 (verifie la conformite du hachage du contrat).
    function _digest(TrocExchange.Offer memory o) internal view returns (bytes32) {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("TrocExchange"),
                keccak256("2"),
                block.chainid,
                address(ex)
            )
        );
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256(
                    "Offer(address collection,address maker,address taker,uint256 makerTokenId,bytes32 speciesRoot,uint256 makerEth,uint256 takerEth,uint256 expiry,uint256 nonce,uint256 salt)"
                ),
                o.collection,
                o.maker,
                o.taker,
                o.makerTokenId,
                o.speciesRoot,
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

    function _exec(address who, TrocExchange.Offer memory o, bytes memory sig, uint256 tokenId, uint256[] storage species, uint256 value)
        internal
    {
        bytes32[] memory p = M.proof(species, tokenId);
        vm.prank(who);
        ex.executeOffer{value: value}(o, sig, tokenId, p);
    }

    // ------------------------------------------------------------------ cas normaux

    function test_DigestMatchesContract() public view {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        assertEq(_digest(o), ex.offerDigest(o));
    }

    function test_SpeciesLeafFormat() public view {
        assertEq(ex.speciesLeaf(7), keccak256(bytes.concat(keccak256(abi.encode(uint256(7))))));
    }

    function test_SwapSpeciesForSpecies() public {
        // Alice donne #1 (Frost) contre n'importe quel Ember. Bob accepte avec #6 (Ember).
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        uint256 bobBefore = bob.balance;
        _exec(bob, o, sig, 6, ember, FEE);
        assertEq(nft.ownerOf(1), bob);
        assertEq(nft.ownerOf(6), alice);
        assertEq(bob.balance, bobBefore - FEE);
        assertEq(ex.accruedFees(), FEE);
        assertTrue(ex.isFilled(ex.hashOffer(o)));
    }

    function test_AnyHolderOfSpeciesCanAccept() public {
        // Meme offre : Carol (detentrice de #11, Ember) peut aussi accepter.
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        _exec(carol, o, _sign(alicePk, o), 11, ember, FEE);
        assertEq(nft.ownerOf(1), carol);
        assertEq(nft.ownerOf(11), alice);
    }

    function test_TakerChoosesWhichOfHisSpecies() public {
        // Bob a deux Ember (#6, #7) : il choisit #7.
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        _exec(bob, o, _sign(alicePk, o), 7, ember, FEE);
        assertEq(nft.ownerOf(7), alice);
        assertEq(nft.ownerOf(6), bob);
    }

    function test_SwapWithTakerEth() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0.5 ether);
        uint256 aliceBefore = alice.balance;
        _exec(bob, o, _sign(alicePk, o), 6, ember, 0.5 ether + FEE);
        // 1 % retenu sur l'ETH recu par Alice : 0,495 ETH ; tresorerie : 0,001 + 0,005 ETH.
        assertEq(alice.balance, aliceBefore + 0.495 ether);
        assertEq(ex.accruedFees(), FEE + 0.005 ether);
    }

    function test_SwapWithMakerEthFromDeposit() public {
        vm.prank(alice);
        ex.deposit{value: 1 ether}();
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0.3 ether, 0);
        uint256 bobBefore = bob.balance;
        _exec(bob, o, _sign(alicePk, o), 6, ember, FEE);
        // Bob recoit 99 % des 0,3 ETH (0,297) et paie la commission fixe.
        assertEq(bob.balance, bobBefore + 0.297 ether - FEE);
        assertEq(ex.deposits(alice), 0.7 ether);
        assertEq(ex.accruedFees(), FEE + 0.003 ether);
        assertEq(address(ex).balance, 0.7 ether + FEE + 0.003 ether);
    }

    function test_CounterOfferReservedToOneWallet() public {
        // Contre-offre de Bob reservee a Alice : #6 (Ember) contre un Frost.
        TrocExchange.Offer memory o = _offer(bob, alice, 6, FROST, 0, 0);
        bytes memory sig = _sign(bobPk, o);
        bytes32[] memory p = M.proof(frost, 2);
        vm.prank(carol); // Carol n'a pas de Frost de toute facon, mais surtout n'est pas autorisee
        vm.expectRevert(TrocExchange.TakerNotAllowed.selector);
        ex.executeOffer{value: FEE}(o, sig, 2, p);
        vm.prank(alice);
        ex.executeOffer{value: FEE}(o, sig, 2, p);
        assertEq(nft.ownerOf(2), bob);
        assertEq(nft.ownerOf(6), alice);
    }

    function test_EmitsEvent() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = M.proof(ember, 6);
        vm.expectEmit(true, true, true, true);
        emit TrocExchange.OfferExecuted(ex.hashOffer(o), alice, bob, 1, 6, EMBER, 0, 0, FEE, 0);
        vm.prank(bob);
        ex.executeOffer{value: FEE}(o, sig, 6, p);
    }

    function test_IsInSpeciesView() public view {
        assertTrue(ex.isInSpecies(EMBER, 6, M.proof(ember, 6)));
        assertFalse(ex.isInSpecies(EMBER, 8, M.proof(frost, 8)));
        assertFalse(ex.isInSpecies(keccak256("nope"), 6, M.proof(ember, 6)));
    }

    function test_SmartWalletMakerERC1271() public {
        SmartWalletMaker w = new SmartWalletMaker(carol, ex);
        nft.mint(address(w), 1); // 13 (Ember)
        w.approveAll(nft);
        TrocExchange.Offer memory o = _offer(address(w), address(0), 13, FROST, 0, 0.1 ether);
        _exec(bob, o, _sign(carolPk, o), 8, frost, 0.1 ether + FEE);
        assertEq(nft.ownerOf(13), bob);
        assertEq(nft.ownerOf(8), address(w));
        assertEq(address(w).balance, 0.099 ether);
    }

    function test_WithdrawFeesToTreasury() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        _exec(bob, o, _sign(alicePk, o), 6, ember, FEE);
        vm.prank(carol);
        ex.withdrawFees();
        assertEq(treasury.balance, FEE);
    }

    // ------------------------------------------------------------------ espece : rejets

    function test_RevertTokenNotInRequestedSpecies() public {
        // Bob tente de donner #8 (Frost) a une offre qui demande Ember, avec la preuve Frost.
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = M.proof(frost, 8);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSpeciesProof.selector);
        ex.executeOffer{value: FEE}(o, sig, 8, p);
    }

    function test_RevertProofForAnotherToken() public {
        // Preuve valide de #6 (Ember) mais Bob annonce #9 (Moss).
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSpeciesProof.selector);
        ex.executeOffer{value: FEE}(o, sig, 9, p);
    }

    function test_RevertEmptyProof() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSpeciesProof.selector);
        ex.executeOffer{value: FEE}(o, sig, 6, new bytes32[](0));
    }

    function test_RevertProofTooLong() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSpeciesProof.selector);
        ex.executeOffer{value: FEE}(o, sig, 6, new bytes32[](33));
    }

    function test_RevertUnregisteredSpecies() public {
        uint256[] memory fake = new uint256[](2);
        fake[0] = 6;
        fake[1] = 8;
        bytes32 root = M.root(fake);
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, root, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = M.proof(fake, 8);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.UnknownSpecies.selector);
        ex.executeOffer{value: FEE}(o, sig, 8, p);
    }

    function test_RevertRevokedSpecies() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(owner);
        ex.revokeSpecies(EMBER);
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.UnknownSpecies.selector);
        ex.executeOffer{value: FEE}(o, sig, 6, p);
    }

    function test_RevertTamperedSpeciesRoot() public {
        // Bob remplace l'espece demandee par Moss (qu'il possede) : la signature ne correspond plus.
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        o.speciesRoot = MOSS;
        bytes32[] memory p = M.proof(moss, 9);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSignature.selector);
        ex.executeOffer{value: FEE}(o, sig, 9, p);
    }

    function test_RevertSameToken() public {
        // Alice donne #2 (Frost) et demande Frost : elle ne peut pas recevoir son propre #2.
        TrocExchange.Offer memory o = _offer(alice, address(0), 2, FROST, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = M.proof(frost, 2);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.SameToken.selector);
        ex.executeOffer{value: FEE}(o, sig, 2, p);
    }

    function test_RevertTakerDoesNotOwnSpeciesToken() public {
        // #11 est bien un Ember, mais il appartient a Carol, pas a Bob.
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = M.proof(ember, 11);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.NotTokenOwner.selector, 11, bob));
        ex.executeOffer{value: FEE}(o, sig, 11, p);
    }

    function test_RegisterSpeciesOnlyOwner() public {
        bytes32[] memory r = new bytes32[](1);
        r[0] = keccak256("x");
        string[] memory l = new string[](1);
        l[0] = "X";
        uint256[] memory c = new uint256[](1);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        ex.registerSpecies(r, l, c);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        ex.revokeSpecies(EMBER);
    }

    function test_RegisterSpeciesValidation() public {
        bytes32[] memory r = new bytes32[](1);
        string[] memory l = new string[](2);
        uint256[] memory c = new uint256[](1);
        vm.startPrank(owner);
        vm.expectRevert(TrocExchange.LengthMismatch.selector);
        ex.registerSpecies(r, l, c);
        l = new string[](1);
        vm.expectRevert(TrocExchange.UnknownSpecies.selector); // racine nulle refusee
        ex.registerSpecies(r, l, c);
        vm.stopPrank();
    }

    function test_RegisterSpeciesEmitsLabel() public {
        bytes32 root = keccak256("storm");
        bytes32[] memory r = new bytes32[](1);
        r[0] = root;
        string[] memory l = new string[](1);
        l[0] = "Storm";
        uint256[] memory c = new uint256[](1);
        c[0] = 140;
        vm.expectEmit(true, false, false, true);
        emit TrocExchange.SpeciesRegistered(root, "Storm", 140);
        vm.prank(owner);
        ex.registerSpecies(r, l, c);
        assertTrue(ex.isSpeciesRoot(root));
    }

    // ------------------------------------------------------------------ regles generales : rejets

    function test_RevertWrongCollectionField() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        o.collection = address(otherNft);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.WrongCollection.selector);
        ex.executeOffer{value: FEE}(o, sig, 6, p);
    }

    function test_RevertExpired() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = M.proof(ember, 6);
        vm.warp(o.expiry + 1);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.OfferExpired.selector);
        ex.executeOffer{value: FEE}(o, sig, 6, p);
    }

    function test_ExpiryIsInclusive() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.warp(o.expiry);
        _exec(bob, o, sig, 6, ember, FEE);
    }

    function test_RevertSignatureFromOtherKey() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(carolPk, o);
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSignature.selector);
        ex.executeOffer{value: FEE}(o, sig, 6, p);
    }

    function test_RevertTamperedEth() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 1 ether);
        bytes memory sig = _sign(alicePk, o);
        o.takerEth = 0;
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSignature.selector);
        ex.executeOffer{value: FEE}(o, sig, 6, p);
    }

    function test_RevertHighSMalleableSignature() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(alicePk, _digest(o));
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes memory sig2 = abi.encodePacked(r, bytes32(n - uint256(s)), v == 27 ? uint8(28) : uint8(27));
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSignature.selector);
        ex.executeOffer{value: FEE}(o, sig2, 6, p);
    }

    function test_RevertDoubleExecution() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        _exec(bob, o, sig, 6, ember, FEE);
        // Remise en etat (Bob rend #1, Alice rend #6) : seule la marque isFilled bloque le rejeu.
        vm.prank(bob);
        nft.transferFrom(bob, alice, 1);
        vm.prank(alice);
        nft.transferFrom(alice, bob, 6);
        bytes32[] memory p = M.proof(ember, 7);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.OfferAlreadyFilled.selector);
        ex.executeOffer{value: FEE}(o, sig, 7, p);
    }

    function test_RevertCrossChainReplay() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.chainId(1);
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSignature.selector);
        ex.executeOffer{value: FEE}(o, sig, 6, p);
    }

    function test_RevertOtherExchangeDeploymentReplay() public {
        TrocExchange ex2 = new TrocExchange(address(nft), treasury, owner);
        bytes32[] memory r = new bytes32[](1);
        r[0] = EMBER;
        string[] memory l = new string[](1);
        uint256[] memory c = new uint256[](1);
        vm.prank(owner);
        ex2.registerSpecies(r, l, c);
        vm.prank(alice);
        nft.setApprovalForAll(address(ex2), true);
        vm.prank(bob);
        nft.setApprovalForAll(address(ex2), true);
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o); // signee pour ex
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidSignature.selector);
        ex2.executeOffer{value: FEE}(o, sig, 6, p);
    }

    function test_CancelOffer() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(alice);
        ex.cancelOffer(o);
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.OfferIsCancelled.selector);
        ex.executeOffer{value: FEE}(o, sig, 6, p);
    }

    function test_RevertCancelByNonMaker() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.NotOfferMaker.selector);
        ex.cancelOffer(o);
    }

    function test_RevertCancelAfterFill() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        _exec(bob, o, _sign(alicePk, o), 6, ember, FEE);
        vm.prank(alice);
        vm.expectRevert(TrocExchange.OfferAlreadyFilled.selector);
        ex.cancelOffer(o);
    }

    function test_CancelAllViaNonce() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(alice);
        ex.cancelAllOffers();
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.InvalidNonce.selector);
        ex.executeOffer{value: FEE}(o, sig, 6, p);
    }

    function test_RevertMakerNoLongerOwner() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        vm.prank(alice);
        nft.transferFrom(alice, carol, 1);
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.NotTokenOwner.selector, 1, alice));
        ex.executeOffer{value: FEE}(o, sig, 6, p);
    }

    function test_RevertMakerNotApproved() public {
        vm.prank(alice);
        nft.setApprovalForAll(address(ex), false);
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.NotApproved.selector, 1, alice));
        ex.executeOffer{value: FEE}(o, sig, 6, p);
    }

    function test_RevertTakerNotApproved() public {
        vm.prank(bob);
        nft.setApprovalForAll(address(ex), false);
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.NotApproved.selector, 6, bob));
        ex.executeOffer{value: FEE}(o, sig, 6, p);
    }

    function test_SingleTokenApprovalWorks() public {
        vm.prank(alice);
        nft.setApprovalForAll(address(ex), false);
        vm.prank(alice);
        nft.approve(address(ex), 1);
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        _exec(bob, o, _sign(alicePk, o), 6, ember, FEE);
        assertEq(nft.ownerOf(1), bob);
    }

    function test_RevertMakerCannotTakeOwnOffer() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, MOSS, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = M.proof(moss, 3);
        vm.prank(alice);
        vm.expectRevert(TrocExchange.MakerCannotTake.selector);
        ex.executeOffer{value: FEE}(o, sig, 3, p);
    }

    function test_RevertNoFee() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.IncorrectEthValue.selector, FEE, 0));
        ex.executeOffer(o, sig, 6, p);
    }

    function test_RevertOverpayment() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.IncorrectEthValue.selector, FEE, 2 * FEE));
        ex.executeOffer{value: 2 * FEE}(o, sig, 6, p);
    }

    function test_RevertUnderpaidCompensation() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 1 ether);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.IncorrectEthValue.selector, 1 ether + FEE, 1 ether));
        ex.executeOffer{value: 1 ether}(o, sig, 6, p);
    }

    function test_RevertInsufficientMakerDeposit() public {
        vm.prank(alice);
        ex.deposit{value: 0.1 ether}();
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0.5 ether, 0);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TrocExchange.InsufficientDeposit.selector, 0.5 ether, 0.1 ether));
        ex.executeOffer{value: FEE}(o, sig, 6, p);
    }

    function test_RevertBothSidesEth() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0.1 ether, 0.2 ether);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.BothSidesEth.selector);
        ex.executeOffer{value: 0.2 ether + FEE}(o, sig, 6, p);
    }

    function test_RevertWhenPaused_CancelAndWithdrawStillWork() public {
        vm.prank(alice);
        ex.deposit{value: 1 ether}();
        vm.prank(owner);
        ex.pause();
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        bytes32[] memory p = M.proof(ember, 6);
        vm.prank(bob);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        ex.executeOffer{value: FEE}(o, sig, 6, p);
        vm.startPrank(alice);
        ex.cancelOffer(o);
        ex.withdraw(1 ether);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ atomicite et attaques

    function test_AtomicRevertIfMakerRejectsEth() public {
        SmartWalletMaker w = new SmartWalletMaker(carol, ex);
        nft.mint(address(w), 1); // 13 (Ember)
        w.approveAll(nft);
        w.setRejectEth(true);
        TrocExchange.Offer memory o = _offer(address(w), address(0), 13, FROST, 0, 0.1 ether);
        bytes memory sig = _sign(carolPk, o);
        bytes32[] memory p = M.proof(frost, 8);
        vm.prank(bob);
        vm.expectRevert(TrocExchange.EthTransferFailed.selector);
        ex.executeOffer{value: 0.1 ether + FEE}(o, sig, 8, p);
        assertEq(nft.ownerOf(13), address(w), "NFT du maker non transfere");
        assertEq(nft.ownerOf(8), bob, "NFT du taker non transfere");
    }

    function test_ReentrancyFromTakerReceiverIsBlocked() public {
        ReentrantTaker atk = new ReentrantTaker(ex);
        nft.mint(address(atk), 1); // 13 (Ember)
        atk.approveAll(nft);
        vm.deal(address(atk), 1 ether);
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        atk.attack{value: FEE}(o, sig, 13, M.proof(ember, 13));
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
        TrocExchange.Offer memory o = _offer(address(w), address(0), 13, FROST, 0, 0.2 ether);
        _exec(bob, o, _sign(carolPk, o), 8, frost, 0.2 ether + FEE);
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
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        _exec(bob, o, _sign(alicePk, o), 6, ember, FEE);
        vm.expectRevert(TrocExchange.EthTransferFailed.selector);
        ex.withdrawFees();
        assertEq(ex.accruedFees(), FEE);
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

    // ------------------------------------------------------------------ fuzz

    function test_EthFeeIsOnePercentRoundedDown() public view {
        assertEq(ex.ETH_FEE_BPS(), 100);
        assertEq(ex.ethFeeOf(1 ether), 0.01 ether);
        assertEq(ex.ethFeeOf(0.05 ether), 0.0005 ether);
        assertEq(ex.ethFeeOf(99), 0); // arrondi a l'inferieur : jamais plus de 1 %
        assertEq(ex.ethFeeOf(0), 0);
    }

    function test_NoEthMeansOnlyFixedFee() public {
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        _exec(bob, o, _sign(alicePk, o), 6, ember, FEE);
        assertEq(ex.accruedFees(), FEE, "sans ETH echange : seulement 0,001 ETH");
    }

    function testFuzz_FeeIsAlwaysFixed(uint96 takerEth, uint96 makerEth, bool makerPays) public {
        uint256 tEth = makerPays ? 0 : uint256(takerEth) % 5 ether;
        uint256 mEth = makerPays ? uint256(makerEth) % 5 ether : 0;
        if (mEth > 0) {
            vm.prank(alice);
            ex.deposit{value: mEth}();
        }
        uint256 aliceBefore = alice.balance;
        uint256 bobBefore = bob.balance;
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, mEth, tEth);
        _exec(bob, o, _sign(alicePk, o), 6, ember, tEth + FEE);
        uint256 ethFee = (tEth + mEth) / 100;
        assertEq(ex.accruedFees(), FEE + ethFee);
        assertEq(alice.balance, aliceBefore + tEth - (tEth > 0 ? ethFee : 0));
        assertEq(bob.balance, bobBefore - tEth - FEE + mEth - (mEth > 0 ? ethFee : 0));
        assertEq(address(ex).balance, ex.deposits(alice) + ex.accruedFees());
    }

    function testFuzz_OnlySpeciesMembersAccepted(uint256 tokenId) public {
        tokenId = bound(tokenId, 1, 12);
        bool isEmber = tokenId == 6 || tokenId == 7 || tokenId == 11;
        address holder = nft.ownerOf(tokenId);
        vm.assume(holder != alice);
        TrocExchange.Offer memory o = _offer(alice, address(0), 1, EMBER, 0, 0);
        bytes memory sig = _sign(alicePk, o);
        // Meilleure "preuve" disponible : celle de l'espece reelle du token.
        bytes32[] memory p = isEmber ? M.proof(ember, tokenId) : (tokenId == 8 || tokenId == 2 ? M.proof(frost, tokenId) : M.proof(moss, tokenId));
        vm.prank(holder);
        if (!isEmber) vm.expectRevert(TrocExchange.InvalidSpeciesProof.selector);
        ex.executeOffer{value: FEE}(o, sig, tokenId, p);
    }
}
