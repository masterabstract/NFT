// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {TrocExchange} from "../src/TrocExchange.sol";
import {MockCollection} from "../src/test/MockCollection.sol";
import {MerkleTestLib as M} from "./helpers/Merkle.sol";

/// @notice Acteur aleatoire : depose, retire, signe et execute des echanges.
contract Handler is Test {
    TrocExchange public ex;
    MockCollection public nft;
    uint256[3] public pks = [uint256(0x1001), 0x1002, 0x1003];
    address[3] public users;
    uint256 public executed;
    uint256 public ghostDeposits;
    uint256 public ghostEthFees;

    // Deux especes de test : tokenIds impairs et pairs (1..12).
    uint256[] odd;
    uint256[] even;
    bytes32 public oddRoot;
    bytes32 public evenRoot;

    constructor(TrocExchange ex_, MockCollection nft_, address owner_) {
        ex = ex_;
        nft = nft_;
        for (uint256 i; i < 3; ++i) {
            users[i] = vm.addr(pks[i]);
            nft.mint(users[i], 4);
            vm.deal(users[i], 100 ether);
            vm.prank(users[i]);
            nft.setApprovalForAll(address(ex), true);
        }
        for (uint256 id = 1; id <= 12; ++id) {
            if (id % 2 == 1) odd.push(id);
            else even.push(id);
        }
        oddRoot = M.root(odd);
        evenRoot = M.root(even);
        bytes32[] memory r = new bytes32[](2);
        r[0] = oddRoot;
        r[1] = evenRoot;
        string[] memory l = new string[](2);
        l[0] = "Odd";
        l[1] = "Even";
        uint256[] memory c = new uint256[](2);
        c[0] = 6;
        c[1] = 6;
        vm.prank(owner_);
        ex.registerSpecies(r, l, c);
    }

    function deposit(uint256 who, uint256 amount) external {
        who = who % 3;
        amount = bound(amount, 1, 1 ether);
        vm.prank(users[who]);
        ex.deposit{value: amount}();
        ghostDeposits += amount;
    }

    function withdraw(uint256 who, uint256 amount) external {
        who = who % 3;
        uint256 bal = ex.deposits(users[who]);
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        vm.prank(users[who]);
        ex.withdraw(amount);
        ghostDeposits -= amount;
    }

    function trade(uint256 makerIdx, uint256 takerIdx, uint256 seedM, uint256 seedT, uint256 eth, bool makerPays)
        external
    {
        makerIdx = makerIdx % 3;
        takerIdx = takerIdx % 3;
        if (makerIdx == takerIdx) return;
        address maker = users[makerIdx];
        address taker = users[takerIdx];
        uint256 mId = _pickOwned(maker, seedM);
        uint256 tId = _pickOwned(taker, seedT);
        if (mId == 0 || tId == 0) return;

        uint256 mEth;
        uint256 tEth;
        eth = bound(eth, 0, 0.5 ether);
        if (makerPays) {
            if (ex.deposits(maker) < eth) return;
            mEth = eth;
        } else {
            tEth = eth;
        }

        _exec(makerIdx, taker, mId, tId, mEth, tEth);
        executed++;
        ghostEthFees += (mEth + tEth) / 100;
        ghostDeposits -= mEth;
    }

    function _exec(uint256 makerIdx, address taker, uint256 mId, uint256 tId, uint256 mEth, uint256 tEth) internal {
        address maker = users[makerIdx];
        bool isOdd = tId % 2 == 1;
        TrocExchange.Offer memory o = TrocExchange.Offer(
            address(nft), maker, address(0), mId, isOdd ? oddRoot : evenRoot, mEth, tEth, block.timestamp + 1, ex.nonces(maker), executed
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pks[makerIdx], ex.offerDigest(o));
        bytes32[] memory proof = M.proof(isOdd ? odd : even, tId);
        uint256 value = tEth + ex.FEE(); // calcule AVANT vm.prank (sinon le prank est consomme)
        vm.prank(taker);
        ex.executeOffer{value: value}(o, abi.encodePacked(r, s, v), tId, proof);
    }

    function _pickOwned(address who, uint256 seed) internal view returns (uint256) {
        uint256 supply = nft.totalSupply();
        for (uint256 k; k < supply; ++k) {
            uint256 id = (((seed % supply) + k) % supply) + 1;
            if (nft.ownerOf(id) == who) return id;
        }
        return 0;
    }
}

contract TrocExchangeInvariantTest is Test {
    TrocExchange ex;
    MockCollection nft;
    Handler handler;

    function setUp() public {
        nft = new MockCollection("ipfs://x/");
        ex = new TrocExchange(address(nft), makeAddr("treasury"), makeAddr("owner"));
        handler = new Handler(ex, nft, makeAddr("owner"));
        targetContract(address(handler));
        bytes4[] memory sel = new bytes4[](3);
        sel[0] = Handler.deposit.selector;
        sel[1] = Handler.withdraw.selector;
        sel[2] = Handler.trade.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: sel}));
    }

    /// @notice Le contrat ne detient JAMAIS plus ni moins que depots + commissions.
    function invariant_BalanceEqualsDepositsPlusFees() public view {
        assertEq(address(ex).balance, handler.ghostDeposits() + ex.accruedFees());
    }

    /// @notice Commission = exactement 0,001 ETH par echange reussi.
    function invariant_FeesExactlyFixedPerTrade() public view {
        // 0,001 ETH fixe par echange + exactement 1 % de l'ETH echange, rien d'autre.
        assertEq(ex.accruedFees(), handler.executed() * ex.FEE() + handler.ghostEthFees());
    }

    /// @notice Le contrat ne detient jamais aucun NFT (pas de depot).
    function invariant_ExchangeNeverHoldsNfts() public view {
        assertEq(nft.balanceOf(address(ex)), 0);
    }
}
