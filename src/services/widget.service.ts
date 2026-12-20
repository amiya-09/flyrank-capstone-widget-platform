import type { Widget, WidgetType } from '@prisma/client';
import { HttpError } from '../lib/httpError';
import type { WidgetData, WidgetRepository } from '../repositories/widget.repository';
import type {
  CreateWidgetInput,
  DisplayOptions,
  UpdateWidgetInput,
  WidgetField,
} from '../validation/widget.schemas';

export interface WidgetServiceOptions {
  widgets: WidgetRepository;
  publicBaseUrl: string;
}

export interface EmbedInfo {
  scriptUrl: string;
  snippet: string;
}

export interface WidgetView {
  id: string;
  type: WidgetType;
  title: string;
  description: string | null;
  buttonText: string;
  fields: WidgetField[];
  displayOptions: DisplayOptions;
  isActive: boolean;
  allowedOrigins: string[];
  createdAt: Date;
  updatedAt: Date;
  embed: EmbedInfo;
}

export interface WidgetService {
  create(ownerId: string, input: CreateWidgetInput): Promise<WidgetView>;
  list(ownerId: string): Promise<WidgetView[]>;
  get(ownerId: string, id: string): Promise<WidgetView>;
  update(ownerId: string, id: string, input: UpdateWidgetInput): Promise<WidgetView>;
  remove(ownerId: string, id: string): Promise<void>;
  embed(ownerId: string, id: string): Promise<EmbedInfo>;
}

function notFound(): HttpError {
  // Same answer for "doesn't exist" and "belongs to someone else": never confirm another tenant's ids.
  return new HttpError(404, 'WIDGET_NOT_FOUND', 'Widget not found');
}

// Rules that depend on more than one field, checked on the final widget (after a PATCH is merged).
function checkWidgetRules(type: WidgetType, fields: WidgetField[]): void {
  if (type === 'signup_form' && !fields.some((f) => f.kind === 'email')) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Request body is invalid', [
      { field: 'fields', message: 'A signup_form widget needs at least one email field' },
    ]);
  }
}

export function createWidgetService(options: WidgetServiceOptions): WidgetService {
  const { widgets, publicBaseUrl } = options;

  function embedFor(id: string): EmbedInfo {
    const url = new URL('/widget.js', publicBaseUrl);
    url.searchParams.set('id', id);
    const scriptUrl = url.toString();
    return { scriptUrl, snippet: `<script src="${scriptUrl}" async></script>` };
  }

  function toView(widget: Widget): WidgetView {
    return {
      id: widget.id,
      type: widget.type,
      title: widget.title,
      description: widget.description,
      buttonText: widget.buttonText,
      // Stored as JSON; always written through the Zod schemas, so the shape is known.
      fields: widget.fields as unknown as WidgetField[],
      displayOptions: widget.displayOptions as unknown as DisplayOptions,
      isActive: widget.isActive,
      allowedOrigins: widget.allowedOrigins,
      createdAt: widget.createdAt,
      updatedAt: widget.updatedAt,
      embed: embedFor(widget.id),
    };
  }

  async function findOrThrow(ownerId: string, id: string): Promise<Widget> {
    const widget = await widgets.findForOwner(ownerId, id);
    if (!widget) throw notFound();
    return widget;
  }

  return {
    async create(ownerId, input) {
      checkWidgetRules(input.type, input.fields);
      const widget = await widgets.create(ownerId, {
        type: input.type,
        title: input.title,
        description: input.description ?? null,
        buttonText: input.buttonText,
        fields: input.fields,
        displayOptions: input.displayOptions,
        isActive: input.isActive,
        allowedOrigins: input.allowedOrigins,
      });
      return toView(widget);
    },

    async list(ownerId) {
      return (await widgets.listByOwner(ownerId)).map(toView);
    },

    async get(ownerId, id) {
      return toView(await findOrThrow(ownerId, id));
    },

    async update(ownerId, id, input) {
      const current = await findOrThrow(ownerId, id);
      const currentFields = current.fields as unknown as WidgetField[];
      checkWidgetRules(input.type ?? current.type, input.fields ?? currentFields);

      const changes: Partial<WidgetData> = {};
      if (input.type !== undefined) changes.type = input.type;
      if (input.title !== undefined) changes.title = input.title;
      if (input.description !== undefined) changes.description = input.description;
      if (input.buttonText !== undefined) changes.buttonText = input.buttonText;
      if (input.fields !== undefined) changes.fields = input.fields;
      if (input.isActive !== undefined) changes.isActive = input.isActive;
      if (input.allowedOrigins !== undefined) changes.allowedOrigins = input.allowedOrigins;
      if (input.displayOptions !== undefined) {
        changes.displayOptions = {
          ...(current.displayOptions as unknown as DisplayOptions),
          ...input.displayOptions,
        };
      }

      const updated = await widgets.updateForOwner(ownerId, id, changes);
      if (!updated) throw notFound(); // deleted between our read and our write
      return toView(updated);
    },

    async remove(ownerId, id) {
      const deleted = await widgets.deleteForOwner(ownerId, id);
      if (!deleted) throw notFound();
    },

    async embed(ownerId, id) {
      const widget = await findOrThrow(ownerId, id);
      return embedFor(widget.id);
    },
  };
}
