declare global {
  namespace App {
    interface Error {
      /** The server gives one when it is about another server: then `message` names that one and is written to be shown. */
      code?: string;
    }
  }
}

export {};
