import type { PrismaClient, User } from '@prisma/client';

export interface NewUser {
  email: string;
  passwordHash: string;
  companyName: string;
}

// The only code that reads or writes the User table.
export interface UserRepository {
  findByEmail(email: string): Promise<User | null>;
  findById(id: string): Promise<User | null>;
  create(data: NewUser): Promise<User>;
}

export function createUserRepository(prisma: PrismaClient): UserRepository {
  return {
    findByEmail: (email) => prisma.user.findUnique({ where: { email } }),
    findById: (id) => prisma.user.findUnique({ where: { id } }),
    create: (data) => prisma.user.create({ data }),
  };
}
