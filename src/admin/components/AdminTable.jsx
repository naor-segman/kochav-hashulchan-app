import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import Icon from "../../components/ui/Icon.jsx";
import NotMigrated from "./NotMigrated.jsx";
import { rpcErrorMessage } from "../lib/adminRpc.js";
import { useMinWidth } from "../lib/adminHooks.js";
import { effectiveQuery, MIN_QUERY, SEARCH_DEBOUNCE_MS } from "../lib/useListParams.js";
import { formatCount } from "../lib/adminFormat.js";
import { PAGE_SIZE } from "../lib/useAdminList.js";
import styles from "./AdminTable.module.css";

/**
 * Every admin list (spec §6.1, D6–D8): server search, chips, sort and
 * filters in the URL, a table from 768px and cards below it, "הצגת עוד 50",
 * the footer "מציגים N מתוך M", and every state a list can be in.
 *
 *   list      the useAdminList() result
 *   params / setParams / filtered   from useListParams()
 *   search    { label, placeholder }  → param `q`, debounced 300 ms, ≥ 2 characters
 *   chips     { param, label, options: [{ value, label }] }
 *   sorts     [{ value, label }]      → param `sort`
 *   selects   [{ param, label, options: [{ value, label }] }]
 *   columns   [{ key, label, render(row), ltr, num }]
 *   renderCard(row)   the card body below 768px
 *   rowLink(row)      where a row goes (the first cell and the whole card link there)
 *   layout            "cards" — cards at every width (the work queues, whose rows
 *                     hold a message, a stack and actions, read badly as a table row)
 *
 * The rows are the server's answer to the current URL and nothing else: the
 * table never filters or sorts what it was given (that was the old panel's
 * "searching the newest 500" — WORKPLAN 112).
 */
export default function AdminTable({
  list, params, setParams, filtered = false, onClearFilters,
  search, chips, sorts, selects = [], columns, renderCard, rowLink,
  emptyText = "אין כאן עדיין כלום.", filteredEmptyText = "אין תוצאות לחיפוש ולסינון האלה.",
  caption, layout,
}) {
  const wide = useMinWidth(768) && layout !== "cards";

  return (
    <div className={styles.wrap}>
      {(search || chips || sorts || selects.length > 0) && (
        <div className={styles.toolbar}>
          {search && <SearchBox value={params.q ?? ""} onSearch={(q) => setParams({ q }, { replace: true })} {...search} />}
          {chips && (
            <div className={styles.chips} role="group" aria-label={chips.label ?? "סינון"}>
              {chips.options.map((o) => {
                const on = (params[chips.param] ?? chips.options[0].value) === o.value;
                return (
                  <button key={o.value} type="button" className={`${styles.chip} ${on ? styles.chipOn : ""}`}
                    aria-pressed={on} onClick={() => setParams({ [chips.param]: o.value })}>
                    {o.label}
                  </button>
                );
              })}
            </div>
          )}
          {(sorts || selects.length > 0) && (
            <div className={styles.selects}>
              {selects.map((s) => (
                <label key={s.param} className={styles.selectLabel}>
                  <span>{s.label}</span>
                  <select className={styles.select} value={params[s.param] ?? ""} onChange={(e) => setParams({ [s.param]: e.target.value })}>
                    {s.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </label>
              ))}
              {sorts && (
                <label className={styles.selectLabel}>
                  <span>מיון</span>
                  <select className={styles.select} value={params.sort ?? sorts[0].value} onChange={(e) => setParams({ sort: e.target.value })}>
                    {sorts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </label>
              )}
            </div>
          )}
        </div>
      )}

      <Body list={list} wide={wide} columns={columns} renderCard={renderCard} rowLink={rowLink}
        filtered={filtered} onClearFilters={onClearFilters} emptyText={emptyText}
        filteredEmptyText={filteredEmptyText} caption={caption} />
    </div>
  );
}

function SearchBox({ value, onSearch, label = "חיפוש", placeholder = "" }) {
  const [text, setText] = useState(value);
  const [synced, setSynced] = useState(value);
  const timer = useRef(null);
  // The URL changed from outside (back button, "ניקוי"): follow it, unless the
  // box already holds a query that means the same thing.
  if (value !== synced) {
    setSynced(value);
    if (effectiveQuery(text) !== value) setText(value);
  }
  useEffect(() => () => clearTimeout(timer.current), []);
  const onChange = (e) => {
    const v = e.target.value;
    setText(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const q = effectiveQuery(v);
      if (q !== value) onSearch(q);
    }, SEARCH_DEBOUNCE_MS);
  };
  const short = text.trim().length > 0 && text.trim().length < MIN_QUERY;
  return (
    <div className={styles.search}>
      <label className={styles.searchLabel}>
        <span className={styles.srOnly}>{label}</span>
        <Icon name="search" size={16} className={styles.searchIcon} />
        <input type="search" className={styles.searchInput} value={text} onChange={onChange}
          placeholder={placeholder} enterKeyHint="search" autoComplete="off" spellCheck={false} />
      </label>
      {short && <p className={styles.hint}>הקלידו לפחות {MIN_QUERY} תווים כדי לחפש.</p>}
    </div>
  );
}

function Body({ list, wide, columns, renderCard, rowLink, filtered, onClearFilters, emptyText, filteredEmptyText, caption }) {
  if (list.status === "loading") {
    return <p className={styles.state} role="status">טוענים…</p>;
  }
  if (list.status === "error") {
    if (list.error?.kind === "notMigrated") return <NotMigrated />;
    return (
      <div className={styles.errorBox} role="alert">
        <p className={styles.errorText}>{rpcErrorMessage(list.error)}</p>
        <button type="button" className={styles.btn} onClick={list.reload}>נסו שוב</button>
      </div>
    );
  }
  if (list.rows.length === 0 && !list.refreshing) {
    return filtered ? (
      <div className={styles.empty}>
        <p className={styles.emptyText}>{filteredEmptyText}</p>
        {onClearFilters && <button type="button" className={styles.btn} onClick={onClearFilters}>ניקוי החיפוש והסינון</button>}
      </div>
    ) : (
      <div className={styles.empty}><p className={styles.emptyText}>{emptyText}</p></div>
    );
  }

  const remaining = list.total !== null && !list.totalCapped ? Math.max(0, list.total - list.rows.length) : PAGE_SIZE;
  const more = Math.min(PAGE_SIZE, remaining || PAGE_SIZE);
  return (
    <>
      {list.error && list.status === "ready" && (
        <p className={styles.staleNote} role="status">הרענון האחרון לא הצליח — מוצגים הנתונים הקודמים. {rpcErrorMessage(list.error)}</p>
      )}
      <div className={`${styles.results} ${list.refreshing ? styles.busy : ""}`} aria-busy={list.refreshing || undefined}>
        {wide ? (
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              {caption && <caption className={styles.srOnly}>{caption}</caption>}
              <thead>
                <tr>{columns.map((c) => <th key={c.key} scope="col" className={c.num ? styles.num : undefined}>{c.label}</th>)}</tr>
              </thead>
              <tbody>
                {list.rows.map((row) => (
                  <tr key={row.id}>
                    {columns.map((c, i) => {
                      const content = c.render ? c.render(row) : row[c.key];
                      const cls = [c.num ? styles.num : "", c.ltr ? styles.ltr : ""].join(" ").trim() || undefined;
                      return (
                        <td key={c.key} className={cls} dir={c.ltr ? "ltr" : undefined}>
                          {i === 0 && rowLink ? <Link to={rowLink(row)} className={styles.rowLink}>{content}</Link> : content}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <ul className={styles.cards}>
            {list.rows.map((row) => (
              <li key={row.id}>
                {rowLink
                  ? <Link to={rowLink(row)} className={`${styles.card} ${styles.cardLink}`}>{renderCard(row)}</Link>
                  : <div className={styles.card}>{renderCard(row)}</div>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className={styles.footer}>
        <p className={styles.count} data-testid="list-count">
          {list.total === null
            ? `מציגים ${formatCount(list.rows.length)}`
            : list.totalCapped
              ? `מציגים ${formatCount(list.rows.length)} מתוך יותר מ־10,000`
              : `מציגים ${formatCount(list.rows.length)} מתוך ${formatCount(list.total)}`}
        </p>
        {list.hasMore && (
          <button type="button" className={styles.btn} onClick={list.loadMore} disabled={list.loadingMore}>
            {list.loadingMore ? "טוענים…" : `הצגת עוד ${formatCount(more)}`}
          </button>
        )}
      </div>
      {list.moreError && (
        <div className={styles.errorBox} role="alert">
          <p className={styles.errorText}>לא הצלחנו לטעון עוד. {rpcErrorMessage(list.moreError)}</p>
          <button type="button" className={styles.btn} onClick={list.loadMore}>נסו שוב</button>
        </div>
      )}
    </>
  );
}
