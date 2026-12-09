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
  InvalidProof: "One of the dragons you give does not match what the author asked for.",
  DuplicateToken: "The same dragon cannot be used twice in a trade.",
  EmptyTrade: "A trade needs at least one dragon.",
  TooManyTokens: "At most 10 dragons on each side.",
  EmptyWant: "This offer contains an invalid request.",
  BothSidesEth: "ETH can only be added on one side.",
  NotTokenOwner: "One of the dragons has changed owner.",
  NotApproved: "The exchange contract is not approved to transfer one of the dragons.",
  LengthMismatch: "Pick one dragon for each requested line.",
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
    // Refus du registre de transfert de la collection (OpenSea / Limit Break) : le contrat d'echange
    // n'est pas (encore) autorise par l'equipe de la collection a deplacer les dragons.
    if (/0x1de5204e|UnauthorizedTransfer/i.test(e.message + (revert?.signature ?? ""))) {
      return "The Pocket Dragons collection does not allow this exchange contract to move dragons yet. Nothing was sent. The team of the collection must first authorize the contract.";
    }
    if (/insufficient funds/i.test(e.message)) return "Not enough ETH for this transaction and gas.";
    if (/rejected|denied/i.test(e.message)) return "You rejected the request in your wallet.";
    return e.shortMessage || e.message;
  }
  if (e instanceof Error) return e.message;
  return "Unknown error";
}
