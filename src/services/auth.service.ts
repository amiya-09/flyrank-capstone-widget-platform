import { Prisma, type User } from '@prisma/client';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { HttpError } from '../lib/httpError';
import type { UserRepository } from '../repositories/user.repository';
import type { LoginInput, RegisterInput } from '../validation/auth.schemas';

export interface AuthServiceOptions {
  users: UserRepository;
  jwtSecret: string;
  jwtExpiresInSeconds: number;
  bcryptRounds: number;
}

export interface PublicOwner {
  id: string;
  email: string;
  companyName: string;
  createdAt: Date;
}

export interface AuthResult {
  token: string;
  tokenType: 'Bearer';
  expiresIn: number;
  owner: PublicOwner;
}

export interface AuthService {
  register(input: RegisterInput): Promise<AuthResult>;
  login(input: LoginInput): Promise<AuthResult>;
  verifyToken(token: string): string;
  getOwner(ownerId: string): Promise<PublicOwner>;
}

// Never send the password hash back, not even to its owner.
function toPublicOwner(user: User): PublicOwner {
  return { id: user.id, email: user.email, companyName: user.companyName, createdAt: user.createdAt };
}

function invalidCredentials(): HttpError {
  // Same answer for "no such email" and "wrong password", so nobody can find out who has an account.
  return new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
}

export function createAuthService(options: AuthServiceOptions): AuthService {
  const { users, jwtSecret, jwtExpiresInSeconds, bcryptRounds } = options;

  // Used when the email doesn't exist, so login still spends the time of one bcrypt check.
  // Without it, "unknown email" would answer much faster than "wrong password".
  const dummyHash = bcrypt.hashSync('timing-equaliser-not-a-real-password', bcryptRounds);

  function issueToken(user: User): AuthResult {
    const token = jwt.sign({}, jwtSecret, {
      algorithm: 'HS256',
      subject: user.id,
      expiresIn: jwtExpiresInSeconds,
    });
    return { token, tokenType: 'Bearer', expiresIn: jwtExpiresInSeconds, owner: toPublicOwner(user) };
  }

  return {
    async register(input) {
      const passwordHash = await bcrypt.hash(input.password, bcryptRounds);
      try {
        const user = await users.create({
          email: input.email,
          passwordHash,
          companyName: input.companyName,
        });
        return issueToken(user);
      } catch (err) {
        // The database's unique index on email is the real guard, so two sign-ups
        // racing with the same email still end with exactly one account.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw new HttpError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
        }
        throw err;
      }
    },

    async login(input) {
      const user = await users.findByEmail(input.email);
      const passwordMatches = await bcrypt.compare(input.password, user?.passwordHash ?? dummyHash);
      if (!user || !passwordMatches) {
        throw invalidCredentials();
      }
      return issueToken(user);
    },

    verifyToken(token) {
      try {
        // Only HS256 is accepted, which blocks tokens that claim "alg: none" or another algorithm.
        const payload = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
        if (typeof payload === 'string' || !payload.sub) {
          throw new HttpError(401, 'INVALID_TOKEN', 'Token is invalid');
        }
        return payload.sub;
      } catch (err) {
        if (err instanceof HttpError) throw err;
        if (err instanceof jwt.TokenExpiredError) {
          throw new HttpError(401, 'TOKEN_EXPIRED', 'Token has expired, please log in again');
        }
        throw new HttpError(401, 'INVALID_TOKEN', 'Token is invalid');
      }
    },

    async getOwner(ownerId) {
      const user = await users.findById(ownerId);
      if (!user) {
        // A valid token for an account that no longer exists is treated as not logged in.
        throw new HttpError(401, 'INVALID_TOKEN', 'Token is invalid');
      }
      return toPublicOwner(user);
    },
  };
}
