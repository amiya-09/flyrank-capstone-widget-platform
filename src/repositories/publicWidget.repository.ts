import type { PrismaClient, WidgetType } from '@prisma/client';

// What the public side needs to know about a widget: what to draw and who may embed it.
// Nothing about its owner.
export interface PublicWidget {
  id: string;
  type: WidgetType;
  title: string;
  description: string | null;
  buttonText: string;
  fields: unknown;
  displayOptions: unknown;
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
    // The select is an allow-list: ownerId and timestamps are never read on this side.
    findActiveById: (id) =>
      prisma.widget.findFirst({
        where: { id, isActive: true },
        select: {
          id: true,
          type: true,
          title: true,
          description: true,
          buttonText: true,
          fields: true,
          displayOptions: true,
          allowedOrigins: true,
        },
      }),
  };
}
