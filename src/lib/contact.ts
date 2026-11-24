import {
  cleanAttribution,
  cleanMetaId,
  describeAttribution,
  type Attribution,
} from './attribution';

export const CONTACT_RECIPIENTS = [
  'alejandro.guerra@aisolutionsblue.com',
  'cristian.urien@aisolutionsblue.com',
  'pablo.gonzalez@aisolutionsblue.com',
  'marketing@aisolutionsblue.com',
] as const;

// "Blue <marketing@aisolutionsblue.com>" o "marketing@aisolutionsblue.com"
export function parseSender(value: string): { email: string; name?: string } | null {
  const match = value.trim().match(/^(?:(.*?)\s*<\s*([^<>\s]+@[^<>\s]+)\s*>|([^<>\s]+@[^<>\s]+))$/);
  if (!match) return null;
  const email = (match[2] || match[3] || '').trim();
  const name = (match[1] || '').trim().replace(/^"|"$/g, '');
  if (!email) return null;
  return name ? { email, name } : { email };
}

export const CONTACT_INTERESTS = [
  'Agentes de IA (voz, WhatsApp, chat)',
  'Automatización de procesos',
  'Software a medida',
  'Todavía no lo sé',
];
export interface ContactData {
  name: string;
  /** Company of the person, when the form asks for it (the ads landing). */
  company: string;
  email: string;
  phone: string;
  interest: string;
  message: string;
  requestId: string;
  /** Campaign and click identifiers of the visit (UTM, gclid, fbclid). */
  attribution: Attribution;
  /** The visitor accepted advertising cookies: their lead may be reported to Meta and Google. */
  adsConsent: boolean;
  /**
   * The lead may be reported to Meta from the server: advertising cookies, or the form's own
   * optional box (unticked by default), which covers only this submission.
   */
  metaConsent: boolean;
  /** Meta browser identifiers, only sent with advertising consent. */
  fbp: string;
  fbc: string;
}
type Validation = { ok: true; data: ContactData } | { ok: false; message: string };
export function validateContact(form: URLSearchParams): Validation {
  const get = (key: string) => (form.get(key) || '').trim();
  const name = get('name'),
    company = get('company'),
    email = get('email'),
    phone = get('phone'),
    interest = get('interest'),
    message = get('message');
  if (name.length < 2 || name.length > 100 || /[\r\n\x00-\x1f]/.test(name))
    return { ok: false, message: 'Escribe un nombre válido, de entre 2 y 100 caracteres.' };
  if (company.length > 120 || /[\r\n\x00-\x1f]/.test(company))
    return { ok: false, message: 'Revisa el nombre de la empresa (como mucho 120 caracteres).' };
  // Email is optional when there is a phone (the ads landing asks for the phone, not the email).
  if (
    email &&
    (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) || /[\r\n]/.test(email))
  )
    return { ok: false, message: 'Revisa tu dirección de email.' };
  if (phone.length > 30 || (phone && !/^[+\d\s().-]{6,30}$/.test(phone)))
    return { ok: false, message: 'Revisa el teléfono o deja el campo vacío.' };
  if (!email && !phone)
    return { ok: false, message: 'Déjanos un teléfono o un email para poder contactarte.' };
  // Optional since the short form: when sent, it must be one of the listed options.
  if (interest && !CONTACT_INTERESTS.includes(interest))
    return { ok: false, message: 'Selecciona en qué podemos ayudarte.' };
  // Any text is enough («no lo sé» too); each page may ask for more in its own form.
  if (!message || message.length > 3000 || message.includes('\0'))
    return {
      ok: false,
      message: 'Cuéntanos qué necesitas (como mucho 3000 caracteres).',
    };
  if (get('consent') !== 'yes')
    return {
      ok: false,
      message: 'Debes aceptar la política de privacidad y los términos para enviar tu consulta.',
    };
  const suppliedId = get('requestId');
  const requestId = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(
    suppliedId,
  )
    ? suppliedId
    : crypto.randomUUID();
  const adsConsent = get('consent_ads') === 'yes';
  return {
    ok: true,
    data: {
      name,
      company,
      email,
      phone,
      interest: interest || 'Sin indicar',
      message,
      requestId,
      attribution: cleanAttribution((key) => form.get(key)),
      adsConsent,
      metaConsent: adsConsent || get('consent_meta') === 'yes',
      fbp: adsConsent ? cleanMetaId(get('fbp')) : '',
      fbc: adsConsent ? cleanMetaId(get('fbc')) : '',
    },
  };
}

export function contactEmail(data: ContactData) {
  return {
    to: [...CONTACT_RECIPIENTS],
    ...(data.email ? { replyTo: data.email } : {}),
    subject: `Nueva consulta Blue · ${data.name}${data.company ? ` (${data.company})` : ''}`,
    text: [
      'Nueva consulta desde aisolutionsblue.com',
      '',
      `Nombre: ${data.name}`,
      ...(data.company ? [`Empresa: ${data.company}`] : []),
      `Email: ${data.email || 'No indicado'}`,
      `Teléfono: ${data.phone || 'No indicado'}`,
      `Interés: ${data.interest}`,
      '',
      'Mensaje:',
      data.message,
      '',
      'El visitante ha aceptado la política de privacidad y los términos y condiciones.',
      ...(data.metaConsent && !data.adsConsent
        ? ['También ha aceptado que se informe a Meta del envío, para medir los anuncios.']
        : []),
      ...origin(data.attribution),
    ].join('\n'),
  };
}

function origin(attribution: Attribution) {
  const lines = describeAttribution(attribution);
  return lines.length
    ? ['', 'Origen de la visita:', ...lines]
    : ['', 'Origen de la visita: directo'];
}

// Bounded, process-local limiter for the standalone Node deployment. Use a shared store if scaling to multiple replicas.
export function createRateLimiter(limit = 5, windowMs = 15 * 60 * 1000, maxEntries = 5000) {
  const entries = new Map<string, { count: number; expires: number }>();
  return (key: string, now = Date.now()) => {
    for (const [id, value] of entries) if (value.expires <= now) entries.delete(id);
    const current = entries.get(key);
    if (current) {
      if (current.count >= limit) return false;
      current.count++;
      return true;
    }
    if (entries.size >= maxEntries) return false;
    entries.set(key, { count: 1, expires: now + windowMs });
    return true;
  };
}
