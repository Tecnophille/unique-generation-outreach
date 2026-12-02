/**
 * Idempotent repairs for visitor-facing CMS copy and contact typos.
 * Runs on every content read so production DB rows pick up fixes without a manual CMS save.
 */

export const CORRECT_CONTACT_EMAIL = 'contact@uniquegenerationoutreach.org';

/**
 * Default public profiles for the footer Connect row.
 * Names match the prior Social Media tile labels (Unique Generation Outreach);
 * no concrete URLs existed in seed/history — vanity paths from those labels + the
 * existing YouTube channel. One-time fill via `socialDefaultsV1` so CMS can clear
 * a platform later without it being re-forced.
 */
export const DEFAULT_SOCIAL_URLS = {
  facebook: 'https://www.facebook.com/UniqueGenerationOutreach',
  instagram: 'https://www.instagram.com/uniquegenerationoutreach/',
  tiktok: 'https://www.tiktok.com/@uniquegenerationoutreach',
  youtube: 'https://www.youtube.com/@UniquegenerationTv-wy5yh',
};
/** Typo domain only — must not match inside the correct `uniquegeneration…` host. */
const EMAIL_TYPO_RE = /(?<![a-z])niquegenerationoutreach\.org/gi;

const CONTACT_STORY_BAD =
  'Official email and phone will replace the placeholders below as soon as they are confirmed. Until then, use the form and the channels listed in the CMS contact fields.';
const CONTACT_STORY_GOOD =
  'Email us, call when you can, or subscribe below — we read every note about volunteering, partnership, gatherings, and prayer.';

const REFLECTIONS_STORY_BAD =
  'These reflections connect faith to ordinary courage: work, family, leadership, and community. Replace samples with official teachings anytime in the CMS.';
const REFLECTIONS_STORY_GOOD =
  'These reflections connect faith to ordinary courage: work, family, leadership, and community. Sit with one this week and let it shape how you serve.';

const VIDEOS_STORY_BAD = 'Videos managed from the CMS YouTube studio.';
const VIDEOS_STORY_GOOD =
  'Messages, gathering highlights, and stories from our YouTube channel — watch with us whenever you need encouragement.';

const EVENTS_STORY_BAD = 'Browse events managed from the CMS Events studio.';
const EVENTS_STORY_GOOD =
  'GHP gatherings mark seasons of fellowship, honour, praise, and blessing. Explore the themes below, or ask us about the next date.';

const NEWSLETTER_BODY_BAD = 'Subscribe to receive the latest updates when contact details are confirmed.';
const NEWSLETTER_BODY_GOOD =
  'Subscribe for news, reflections, and gathering updates from Unique Generation Outreach.';

const SAMPLE_DATE_RE = /^Sample\s*·\s*GHP$/i;

/** Truncated production CMS label was “Bold Voic ” with an empty body. */
export const BOLD_VOICES_YEAR = 'Bold Voices';
export const BOLD_VOICES_TEXT =
  'Bold Voice TV and public platforms that amplify faith, leadership, and community stories across the mission.';
const BOLD_VOICES_TRUNCATED_RE = /^bold\s*voic\s*$/i;

const REFLECTION_DATE_BY_TITLE = [
  { match: /koinonia/i, date: 'GHP · Koinonia' },
  { match: /kavod/i, date: 'GHP · Kavod' },
  { match: /shabach/i, date: 'GHP · Shabach' },
  { match: /berakah/i, date: 'GHP · Berakah' },
];

function fixEmailTypo(value) {
  if (typeof value !== 'string' || !EMAIL_TYPO_RE.test(value)) return value;
  EMAIL_TYPO_RE.lastIndex = 0;
  return value.replace(EMAIL_TYPO_RE, 'uniquegenerationoutreach.org');
}

function deepFixEmails(node, seen = new WeakSet()) {
  if (node == null) return { value: node, changed: false };
  if (typeof node === 'string') {
    const next = fixEmailTypo(node);
    return { value: next, changed: next !== node };
  }
  if (typeof node !== 'object') return { value: node, changed: false };
  if (seen.has(node)) return { value: node, changed: false };
  seen.add(node);

  if (Array.isArray(node)) {
    let changed = false;
    const next = node.map((item) => {
      const result = deepFixEmails(item, seen);
      if (result.changed) changed = true;
      return result.value;
    });
    return { value: changed ? next : node, changed };
  }

  let changed = false;
  const next = { ...node };
  for (const key of Object.keys(node)) {
    const result = deepFixEmails(node[key], seen);
    if (result.changed) {
      next[key] = result.value;
      changed = true;
    }
  }
  return { value: changed ? next : node, changed };
}

function reflectionDateFor(title, fallbackIndex) {
  for (const row of REFLECTION_DATE_BY_TITLE) {
    if (row.match.test(title || '')) return row.date;
  }
  const defaults = ['GHP · Koinonia', 'GHP · Kavod', 'GHP · Berakah'];
  return defaults[fallbackIndex] || 'GHP';
}

function repairSocialDefaults(content) {
  if (content?.socialDefaultsV1) return { value: content, changed: false };

  const social = { ...(content.social || {}) };
  let filled = false;
  for (const [key, url] of Object.entries(DEFAULT_SOCIAL_URLS)) {
    if (!String(social[key] || '').trim()) {
      social[key] = url;
      filled = true;
    }
  }

  return {
    value: { ...content, social, socialDefaultsV1: true },
    changed: true,
    filled,
  };
}

function repairHomeReflections(list) {
  if (!Array.isArray(list) || !list.length) return { value: list, changed: false };
  let changed = false;
  const next = list.map((item, i) => {
    if (!item || typeof item !== 'object') return item;
    if (!SAMPLE_DATE_RE.test(String(item.date || ''))) return item;
    changed = true;
    return { ...item, date: reflectionDateFor(item.title, i) };
  });
  return { value: changed ? next : list, changed };
}

function repairAboutMilestones(list) {
  if (!Array.isArray(list)) return { value: list, changed: false };
  let changed = false;
  const next = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') {
      changed = true;
      continue;
    }
    let year = String(item.year || '').trim();
    let text = String(item.text || '').trim();

    if (BOLD_VOICES_TRUNCATED_RE.test(year)) {
      if (year !== BOLD_VOICES_YEAR) {
        year = BOLD_VOICES_YEAR;
        changed = true;
      }
      if (!text) {
        text = BOLD_VOICES_TEXT;
        changed = true;
      }
    } else if (/^bold\s*voices$/i.test(year) && !text) {
      year = BOLD_VOICES_YEAR;
      text = BOLD_VOICES_TEXT;
      changed = true;
    }

    if (!year && !text) {
      changed = true;
      continue;
    }
    if (!text) {
      // Do not leave empty milestone cells on the public About page.
      changed = true;
      continue;
    }

    if (year !== item.year || text !== item.text) {
      changed = true;
      next.push({ ...item, year, text });
    } else {
      next.push(item);
    }
  }

  return { value: changed ? next : list, changed };
}

/** Positions that tend to clip heads on people cover photos. */
const HEAD_CLIP_POSITIONS = new Set([
  '',
  'center',
  'center center',
  '50% 50%',
  'center 35%',
  'center 28%',
  'center 22%',
  'center 42%',
  'center bottom',
  'center 65%',
]);

function normalizeMediaPosition(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw || HEAD_CLIP_POSITIONS.has(raw)) return 'center top';
  return value;
}

function withNormalizedPosition(item, key = 'imagePosition') {
  if (!item || typeof item !== 'object') return { value: item, changed: false };
  const current = String(item[key] || '').trim();
  const next = normalizeMediaPosition(current);
  if (next === current) return { value: item, changed: false };
  return { value: { ...item, [key]: next }, changed: true };
}

function repairImageFocus(content) {
  // One-time migration for legacy head-clipping crops; never overwrite explicit CMS choices afterwards.
  if (content?.imageFocusRepairsV1 || (content?.publicCopyRepairsV1 || 0) >= 2) {
    return { value: content, changed: false };
  }

  let changed = false;
  const next = { ...content };
  const pages = { ...(next.pages || {}) };

  for (const key of Object.keys(pages)) {
    const page = pages[key];
    if (!page || typeof page !== 'object') continue;
    let pageNext = page;

    const heroFix = withNormalizedPosition(pageNext, 'heroImagePosition');
    if (heroFix.changed) {
      pageNext = heroFix.value;
      changed = true;
    }

    if (Array.isArray(pageNext.events)) {
      let eventsChanged = false;
      const events = pageNext.events.map((ev) => {
        const fix = withNormalizedPosition(ev, 'imagePosition');
        if (fix.changed) eventsChanged = true;
        return fix.value;
      });
      if (eventsChanged) {
        pageNext = { ...pageNext, events };
        changed = true;
      }
    }

    if (pageNext !== page) pages[key] = pageNext;
  }
  next.pages = pages;

  if (Array.isArray(next.gatherings)) {
    let gChanged = false;
    const gatherings = next.gatherings.map((g) => {
      const fix = withNormalizedPosition(g, 'imagePosition');
      if (fix.changed) gChanged = true;
      return fix.value;
    });
    if (gChanged) {
      next.gatherings = gatherings;
      changed = true;
    }
  }

  if (Array.isArray(next.leadership)) {
    let lChanged = false;
    const leadership = next.leadership.map((person) => {
      const fix = withNormalizedPosition(person, 'photoPosition');
      if (fix.changed) lChanged = true;
      return fix.value;
    });
    if (lChanged) {
      next.leadership = leadership;
      changed = true;
    }
  }

  if (Array.isArray(next.events)) {
    let eChanged = false;
    const events = next.events.map((ev) => {
      const fix = withNormalizedPosition(ev, 'imagePosition');
      if (fix.changed) eChanged = true;
      return fix.value;
    });
    if (eChanged) {
      next.events = events;
      changed = true;
    }
  }

  return {
    value: { ...(changed ? next : content), imageFocusRepairsV1: true },
    changed: true,
  };
}

/**
 * @returns {{ content: object, changed: boolean }}
 */
export function applyPublicContentRepairs(raw = {}) {
  let content = { ...raw };
  let changed = false;

  const emailPass = deepFixEmails(content);
  content = emailPass.value;
  if (emailPass.changed) changed = true;

  const contact = { ...(content.contact || {}) };
  if (!String(contact.email || '').trim() || EMAIL_TYPO_RE.test(contact.email || '')) {
    EMAIL_TYPO_RE.lastIndex = 0;
    if (contact.email !== CORRECT_CONTACT_EMAIL) {
      contact.email = CORRECT_CONTACT_EMAIL;
      changed = true;
    }
  }
  if (contact.placeholders && typeof contact.placeholders === 'object') {
    const placeholders = { ...contact.placeholders };
    if (placeholders.email === 'Contact email coming soon') {
      placeholders.email = CORRECT_CONTACT_EMAIL;
      contact.placeholders = placeholders;
      changed = true;
    }
  }
  const newsletter = { ...(contact.newsletter || {}) };
  if (newsletter.body === NEWSLETTER_BODY_BAD) {
    newsletter.body = NEWSLETTER_BODY_GOOD;
    contact.newsletter = newsletter;
    changed = true;
  }
  content.contact = { ...content.contact, ...contact };

  const pages = { ...(content.pages || {}) };
  if (pages.contact?.story === CONTACT_STORY_BAD) {
    pages.contact = { ...pages.contact, story: CONTACT_STORY_GOOD };
    changed = true;
  }
  if (pages.reflections?.story === REFLECTIONS_STORY_BAD) {
    pages.reflections = { ...pages.reflections, story: REFLECTIONS_STORY_GOOD };
    changed = true;
  }
  if (pages.videos?.story === VIDEOS_STORY_BAD) {
    pages.videos = { ...pages.videos, story: VIDEOS_STORY_GOOD };
    changed = true;
  }
  if (
    pages.videos?.cta?.label === 'Contact us' &&
    (pages.videos?.cta?.href === '/contact' || !pages.videos?.cta?.href)
  ) {
    pages.videos = {
      ...pages.videos,
      cta: { label: 'Explore gatherings', href: '/gatherings' },
    };
    changed = true;
  }
  if (pages.events?.story === EVENTS_STORY_BAD) {
    pages.events = { ...pages.events, story: EVENTS_STORY_GOOD };
    changed = true;
  }

  if (pages.about && Array.isArray(pages.about.milestones)) {
    const milestonesFix = repairAboutMilestones(pages.about.milestones);
    if (milestonesFix.changed) {
      pages.about = { ...pages.about, milestones: milestonesFix.value };
      changed = true;
    }
  }

  content.pages = pages;

  const reflectionsFix = repairHomeReflections(content.reflections);
  if (reflectionsFix.changed) {
    content.reflections = reflectionsFix.value;
    changed = true;
  }

  const focusFix = repairImageFocus(content);
  if (focusFix.changed) {
    content = focusFix.value;
    changed = true;
  }

  const socialFix = repairSocialDefaults(content);
  if (socialFix.changed) {
    content = socialFix.value;
    changed = true;
  }

  return { content, changed };
}
