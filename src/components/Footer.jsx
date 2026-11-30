import { Link } from 'react-router-dom';
import { useContent } from '../cms/ContentContext';
import {
  IconFacebook,
  IconInstagram,
  IconTikTok,
  IconX,
  IconYoutube,
} from './Icons';

const EXTRA_EXPLORE = [
  { href: '/events', label: 'Events' },
  { href: '/videos', label: 'Videos' },
  { href: '/resources', label: 'Resources' },
];

const SOCIAL_ITEMS = [
  { key: 'facebook', label: 'Facebook', Icon: IconFacebook },
  { key: 'instagram', label: 'Instagram', Icon: IconInstagram },
  { key: 'tiktok', label: 'TikTok', Icon: IconTikTok },
  { key: 'youtube', label: 'YouTube', Icon: IconYoutube },
  { key: 'twitter', label: 'X / Twitter', Icon: IconX },
];

function exploreLinks(nav = [], pages = {}) {
  const seen = new Set();
  const links = [];

  function push(href, label) {
    const path = String(href || '').split('?')[0].split('#')[0] || '/';
    if (!path.startsWith('/') || seen.has(path)) return;
    if (path !== '/' && !pages[path.slice(1)]) return;
    seen.add(path);
    links.push({ href: path, label: label || path.slice(1) });
  }

  push('/', 'Home');
  for (const item of nav) {
    if (item?.href) push(item.href, item.label);
  }
  for (const item of EXTRA_EXPLORE) {
    push(item.href, item.label);
  }
  return links;
}

export default function Footer() {
  const { content } = useContent();
  const { brand, nav, social, footer, contact, pages } = content;
  const socialLinks = SOCIAL_ITEMS.filter((s) => String(social?.[s.key] || '').trim());
  const email = (contact?.email || '').trim();
  const phone = (contact?.phone || '').trim();
  const tel = phone.replace(/[^\d+]/g, '');
  const explore = exploreLinks(nav, pages || {});

  return (
    <footer className="footer">
      <div className="wrap">
        <div className="footer__grid">
          <div>
            <Link className="footer__brand" to="/">
              <img
                className="footer__logo"
                src="/logo.png"
                alt={brand.name}
                width={2090}
                height={527}
              />
            </Link>
            <p style={{ color: 'var(--muted)', fontSize: '0.92rem', maxWidth: '18rem' }}>
              {footer?.blurb || 'Unity · Empowerment · Opportunities · Transformation'}
            </p>
            {(email || phone) && (
              <ul className="footer__contact">
                {email ? (
                  <li>
                    <a href={`mailto:${email}`}>{email}</a>
                  </li>
                ) : null}
                {phone ? (
                  <li>
                    <a href={tel ? `tel:${tel}` : undefined}>{phone}</a>
                  </li>
                ) : null}
              </ul>
            )}
          </div>
          <div>
            <h4>Connect</h4>
            {socialLinks.length ? (
              <ul className="footer__social">
                {socialLinks.map(({ key, label, Icon }) => (
                  <li key={key}>
                    <a
                      className="footer__social-link"
                      href={social[key]}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <span className="footer__social-icon" aria-hidden="true">
                        <Icon />
                      </span>
                      <span>{label}</span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
            <ul className={socialLinks.length ? 'footer__connect-extra' : undefined}>
              <li>
                <Link to="/contact?topic=volunteering#enquiry">Volunteer with us</Link>
              </li>
              <li>
                <Link to="/contact">Contact</Link>
              </li>
            </ul>
          </div>
          <div>
            <h4>Explore</h4>
            <ul>
              {explore.map((item) => (
                <li key={item.href}>
                  <Link to={item.href}>{item.label}</Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="footer__bottom">
          <p className="footer__copy">
            {footer?.copyright ||
              `Copyright ${new Date().getFullYear()} · ${brand.name}`}
          </p>
          <button
            type="button"
            className="footer__to-top"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          >
            Return to top ↑
          </button>
        </div>
      </div>
    </footer>
  );
}
