// Adds `ownerId` to Express's Request type. Only requireAuth sets it, after the token is verified.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      ownerId?: string;
    }
  }
}

export {};
