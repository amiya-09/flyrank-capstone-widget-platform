import { Prisma, type PrismaClient, type Widget, type WidgetType } from '@prisma/client';

export interface WidgetData {
  type: WidgetType;
  title: string;
  description: string | null;
  buttonText: string;
  fields: Prisma.InputJsonValue;
  displayOptions: Prisma.InputJsonValue;
  isActive: boolean;
  allowedOrigins: string[];
}

// The only code that reads or writes the Widget table.
// Every method takes ownerId and filters by it: this is where tenant isolation is enforced.
// A widget that belongs to someone else looks exactly like a widget that doesn't exist (null / false).
export interface WidgetRepository {
  create(ownerId: string, data: WidgetData): Promise<Widget>;
  listByOwner(ownerId: string): Promise<Widget[]>;
  findForOwner(ownerId: string, id: string): Promise<Widget | null>;
  updateForOwner(ownerId: string, id: string, data: Partial<WidgetData>): Promise<Widget | null>;
  deleteForOwner(ownerId: string, id: string): Promise<boolean>;
}

function isNotFound(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025';
}

export function createWidgetRepository(prisma: PrismaClient): WidgetRepository {
  return {
    create: (ownerId, data) => prisma.widget.create({ data: { ...data, ownerId } }),

    listByOwner: (ownerId) =>
      prisma.widget.findMany({ where: { ownerId }, orderBy: { createdAt: 'desc' } }),

    findForOwner: (ownerId, id) => prisma.widget.findFirst({ where: { id, ownerId } }),

    async updateForOwner(ownerId, id, data) {
      try {
        // One statement: "UPDATE ... WHERE id = ? AND ownerId = ?". No gap between check and write.
        return await prisma.widget.update({ where: { id, ownerId }, data });
      } catch (err) {
        if (isNotFound(err)) return null;
        throw err;
      }
    },

    async deleteForOwner(ownerId, id) {
      try {
        // Its submissions are deleted with it (ON DELETE CASCADE).
        await prisma.widget.delete({ where: { id, ownerId } });
        return true;
      } catch (err) {
        if (isNotFound(err)) return false;
        throw err;
      }
    },
  };
}
