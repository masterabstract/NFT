import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError } from "viem";

/** Traduction des erreurs du contrat TrocExchange en messages clairs. */
const CONTRACT_ERRORS: Record<string, string> = {
  WrongCollection: "This offer is for a different collection.",
  OfferExpired: "This offer has expired.",
  InvalidSignature: "The offer signature is invalid.",
  OfferAlreadyFilled: "This trade has already been completed.",
  OfferIsCancelled: "This offer was cancelled by its author.",
  InvalidNonce: "The author cancelled all of their offers.",
  NotOfferMaker: "Only the author can cancel this offer.",
  TakerNotAllowed: "This offer is reserved for another wallet.",
  MakerCannotTake: "You cannot accept your own offer.",
  UnknownSpecies: "The requested species is not on the official list (it may have been removed).",
  InvalidSpeciesProof: "This dragon does not belong to the requested species.",
  SameToken: "You cannot give the same dragon that is offered.",
  BothSidesEth: "ETH can only be added on one side.",
  NotTokenOwner: "One of the two dragons has changed owner.",
  NotApproved: "The exchange contract is not approved to transfer one of the dragons.",
  LengthMismatch: "Species lists do not match.",
  DirectEthNotAccepted: "Send ETH with the deposit button, not directly.",
  IncorrectEthValue: "Incorrect amount of ETH sent.",
  InsufficientDeposit: "The author's ETH deposit does not cover the added ETH.",
  EthTransferFailed: "An ETH transfer failed.",
  EnforcedPause: "Trading is temporarily paused.",
  ZeroAmount: "The amount must be greater than zero.",
  NothingToWithdraw: "Nothing to withdraw.",
  OwnableUnauthorizedAccount: "Only the contract administrator can do this.",
};

export function explainError(e: unknown): string {
  if (e instanceof BaseError) {
    if (e.walk((x) => x instanceof UserRejectedRequestError)) return "You rejected the request in your wallet.";
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    const name = revert?.data?.errorName;
    if (name && CONTRACT_ERRORS[name]) return CONTRACT_ERRORS[name];
    if (/insufficient funds/i.test(e.message)) return "Not enough ETH for this transaction and gas.";
    if (/rejected|denied/i.test(e.message)) return "You rejected the request in your wallet.";
    return e.shortMessage || e.message;
  }
  if (e instanceof Error) return e.message;
  return "Unknown error";
}
