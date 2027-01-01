import { useMemo, useState, type ReactElement } from 'react';
import { Link } from '@frankenkit/router';
import { DOC_PAGES, findDocPage, type DocPage } from '../data/docs.js';
import { SearchGlassIcon } from './AeroIcons.js';
import { CodeBlock } from './CodeBlock.js';

export interface DocsViewProps {
  readonly slug?: string | undefined;
}

const CATEGORIES: readonly DocPage['category'][] = [
  'Start',
  'Core',
  'Server & Security',
  'Operations',
];

export function DocsView({ slug }: DocsViewProps): ReactElement {
  const [query, setQuery] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);

  const activePage = findDocPage(slug);
  const currentIndex = DOC_PAGES.findIndex((p) => p.slug === activePage.slug);
  const prevPage = currentIndex > 0 ? DOC_PAGES[currentIndex - 1] : undefined;
  const nextPage =
    currentIndex >= 0 && currentIndex < DOC_PAGES.length - 1
      ? DOC_PAGES[currentIndex + 1]
      : undefined;

  const filteredPages = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return DOC_PAGES;
    return DOC_PAGES.filter(
      (page) =>
        page.title.toLowerCase().includes(q) ||
        page.summary.toLowerCase().includes(q) ||
        page.sections.some(
          (sec) =>
            sec.heading.toLowerCase().includes(q) ||
            sec.paragraphs.some((p) => p.toLowerCase().includes(q)),
        ),
    );
  }, [query]);

  return (
    <div className="fk-container">
      <div className="fk-docs-mobile-bar" style={{ paddingTop: '1.2rem' }}>
        <button
          type="button"
          className="fk-gel-btn fk-gel-btn--pearl fk-gel-btn--sm"
          aria-expanded={drawerOpen}
          onClick={() => {
            setDrawerOpen((prev) => !prev);
          }}
        >
          <span>{drawerOpen ? 'Hide Docs Menu' : 'Browse Docs Menu'}</span>
        </button>
        <span className="fk-aero-pill">{activePage.category}</span>
      </div>

      <div className="fk-docs-shell">
        <aside
          className="fk-docs-sidebar fk-aero-chrome"
          data-open={drawerOpen}
          aria-label="Documentation navigation"
        >
          <label
            htmlFor="fk-docs-search"
            className="fk-docs-group-title"
            style={{ display: 'block', marginTop: 0 }}
          >
            Search Docs
          </label>
          <div className="fk-docs-search-wrap">
            <span className="fk-docs-search-icon" aria-hidden="true">
              <SearchGlassIcon size={15} />
            </span>
            <input
              id="fk-docs-search"
              type="search"
              className="fk-aero-input fk-docs-search"
              placeholder="Filter topics, APIs, CLI..."
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
              }}
            />
          </div>

          {CATEGORIES.map((category) => {
            const items = filteredPages.filter((p) => p.category === category);
            if (items.length === 0) return null;
            return (
              <div key={category}>
                <div className="fk-docs-group-title">{category}</div>
                <ul className="fk-docs-nav-list">
                  {items.map((page) => (
                    <li key={page.slug}>
                      <Link
                        to="/docs/[slug]"
                        params={{ slug: page.slug }}
                        className="fk-docs-nav-link"
                        aria-current={page.slug === activePage.slug ? 'page' : undefined}
                        onClick={() => {
                          setDrawerOpen(false);
                        }}
                      >
                        {page.slug === activePage.slug && (
                          <span className="fk-docs-active-dot" aria-hidden="true" />
                        )}
                        <span>{page.title}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}

          {filteredPages.length === 0 && (
            <p style={{ fontSize: '0.86rem', color: 'var(--fk-ink-600)', paddingInline: '0.5rem' }}>
              No matching documentation pages.
            </p>
          )}
        </aside>

        <article key={activePage.slug} className="fk-aero-reading fk-docs-article fk-aero-reveal">
          <nav className="fk-breadcrumbs" aria-label="Breadcrumb">
            <Link to="/">Home</Link>
            <span aria-hidden="true">/</span>
            <Link to="/docs">Docs</Link>
            <span aria-hidden="true">/</span>
            <span>{activePage.category}</span>
            <span aria-hidden="true">/</span>
            <strong>{activePage.title}</strong>
          </nav>

          <h1>{activePage.title}</h1>
          <p style={{ fontSize: '1.06rem', color: 'var(--fk-ink-600)' }}>{activePage.summary}</p>

          {activePage.sections.map((section) => (
            <section key={section.id} id={section.id}>
              <h2>{section.heading}</h2>
              {section.paragraphs.map((paragraph, idx) => (
                <p key={idx}>{paragraph}</p>
              ))}
              {section.bullets && (
                <ul>
                  {section.bullets.map((bullet, idx) => (
                    <li key={idx}>{bullet}</li>
                  ))}
                </ul>
              )}
              {section.table && (
                <div className="fk-docs-table-wrap">
                  <table className="fk-docs-table">
                    <thead>
                      <tr>
                        {section.table.headers.map((header) => (
                          <th key={header}>{header}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {section.table.rows.map((row, rIdx) => (
                        <tr key={rIdx}>
                          {row.map((cell, cIdx) => (
                            <td key={cIdx}>{cIdx === 0 ? <code>{cell}</code> : cell}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {section.code && (
                <CodeBlock
                  code={section.code.code}
                  filename={section.code.filename}
                  language={section.code.language}
                />
              )}
            </section>
          ))}

          <nav className="fk-docs-pager" aria-label="Documentation pagination">
            <div>
              {prevPage && (
                <Link to="/docs/[slug]" params={{ slug: prevPage.slug }} className="fk-pager-link">
                  <span className="fk-pager-label">Previous</span>
                  <span className="fk-pager-title">← {prevPage.title}</span>
                </Link>
              )}
            </div>
            <div>
              {nextPage && (
                <Link to="/docs/[slug]" params={{ slug: nextPage.slug }} className="fk-pager-link">
                  <span className="fk-pager-label">Next</span>
                  <span className="fk-pager-title">{nextPage.title} →</span>
                </Link>
              )}
            </div>
          </nav>
        </article>

        <aside className="fk-docs-toc" aria-label="On this page">
          <h2>On This Page</h2>
          <ul>
            {activePage.sections.map((section) => (
              <li key={section.id}>
                <a href={`#${section.id}`}>{section.heading}</a>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}
