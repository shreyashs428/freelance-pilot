import { BadRequestException, Injectable } from '@nestjs/common';
import { DbService } from '../common/database/db.service';
import { findOwned } from '../common/database/owned';
import { localDate, safeTimezone } from '../common/utils/time';
import { KnowledgeDoc } from '../knowledge/knowledge-doc.entity';
import { Prospect } from '../prospects/prospect.entity';
import type { User } from '../users/user.entity';
import { extractVariables, firstName, lastName, renderTemplate, splitSubject, TEMPLATE_VARIABLES, type RenderedVariable, type TemplateVariable } from './render';
import { RenderTemplateDto } from './templates.dto';

export interface TemplateSummary {
  id: string;
  title: string;
  tags: string[];
  excerpt: string;
  variables: string[];
  hasSubject: boolean;
  updatedAt: string;
}

export interface TemplateList {
  variables: TemplateVariable[];
  templates: TemplateSummary[];
}

export interface RenderedTemplate {
  templateId: string | null;
  title: string | null;
  prospectId: string | null;
  subject: string | null;
  body: string;
  variables: RenderedVariable[];
  missing: string[];
  unknown: string[];
}

/** Raw text preview (keeps `{{var | fallback}}` intact, unlike the markdown-stripping doc excerpt). */
const preview = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 160 ? `${flat.slice(0, 159).trimEnd()}…` : flat;
};
const formatDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
function formatMoney(n: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: n % 1 ? 2 : 0 }).format(n);
  } catch {
    return `${currency} ${n}`;
  }
}

@Injectable()
export class TemplatesService {
  constructor(private readonly db: DbService) {}

  /** Knowledge documents of kind `template`, with the variables each one uses. */
  async list(user: User): Promise<TemplateList> {
    const docs = await this.db.manager.find(KnowledgeDoc, { where: { userId: user.id, kind: 'template' }, order: { title: 'ASC' } });
    return {
      variables: TEMPLATE_VARIABLES,
      templates: docs.map((d) => ({
        id: d.id,
        title: d.title,
        tags: d.tags ?? [],
        excerpt: preview(d.content),
        variables: extractVariables(d.content),
        hasSubject: splitSubject(d.content).subject !== null,
        updatedAt: d.updatedAt,
      })),
    };
  }

  async render(user: User, dto: RenderTemplateDto): Promise<RenderedTemplate> {
    const m = this.db.manager;
    let content = dto.content ?? null;
    let doc: KnowledgeDoc | null = null;
    if (dto.templateId) {
      doc = await findOwned(m, KnowledgeDoc, user.id, dto.templateId, 'Template');
      content = doc.content;
    }
    if (content === null) throw new BadRequestException('Send templateId or content');
    const p = dto.prospectId ? await findOwned(m, Prospect, user.id, dto.prospectId, 'Prospect') : null;
    const currency = user.currency || 'USD';
    const values: Record<string, string | null> = {
      'prospect.name': p?.name ?? null,
      'prospect.firstName': firstName(p?.name),
      'prospect.lastName': lastName(p?.name),
      'prospect.company': p?.company ?? null,
      'prospect.email': p?.email ?? null,
      'prospect.phone': p?.phone ?? null,
      'prospect.website': p?.website?.replace(/^https?:\/\//, '').replace(/\/$/, '') ?? null,
      'prospect.stage': p ? p.stage.charAt(0).toUpperCase() + p.stage.slice(1) : null,
      'prospect.value': p && Number(p.value) > 0 ? formatMoney(Number(p.value), currency) : null,
      'prospect.expectedCloseDate': p?.expectedCloseDate ? formatDate(p.expectedCloseDate) : null,
      'me.name': user.name,
      'me.firstName': firstName(user.name),
      'me.email': user.email,
      'me.businessName': user.businessName ?? null,
      'me.hourlyRate': Number(user.hourlyRate) > 0 ? formatMoney(Number(user.hourlyRate), currency) : null,
      today: formatDate(localDate(new Date(), safeTimezone(user.timezone))),
    };
    const r = renderTemplate(content, values);
    const { subject, body } = splitSubject(r.text);
    return { templateId: doc?.id ?? null, title: doc?.title ?? null, prospectId: p?.id ?? null, subject, body, variables: r.variables, missing: r.missing, unknown: r.unknown };
  }
}
