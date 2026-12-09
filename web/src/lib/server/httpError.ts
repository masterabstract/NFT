/** Erreur HTTP metier (message affichable tel quel par l'interface). */
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
