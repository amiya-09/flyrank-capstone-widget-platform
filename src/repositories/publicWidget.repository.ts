import type { PrismaClient } from '@prisma/client';

// What the public side needs to know about a widget. Nothing about its owner.
export interface PublicWidget {
  id: string;
  fields: unknown;
  allowedOrigins: string[];
}

// PUBLIC lookups: by widget id alone, no owner. Only for routes in routes/public/.
// Admin code must use the owner-scoped WidgetRepository instead.
export interface PublicWidgetRepository {
  findActiveById(id: string): Promise<PublicWidget | null>;
}

export function createPublicWidgetRepository(prisma: PrismaClient): PublicWidgetRepository {
  return {
    // A switched-off widget looks exactly like a missing one to the public.
    findActiveById: (id) =>
      prisma.widget.findFirst({
        where: { id, isActive: true },
        select: { id: true, fields: true, allowedOrigins: true },
      }),
  };
}
