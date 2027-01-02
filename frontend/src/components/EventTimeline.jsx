import "./EventTimeline.css";

function getCategoryClass(category, name = "") {
  if (category) return `event-timeline__dot--${category}`;
  const lower = name.toLowerCase();
  if (lower.includes("created")) return "event-timeline__dot--created";
  if (lower.includes("commit")) return "event-timeline__dot--commit";
  if (lower.includes("reveal")) return "event-timeline__dot--reveal";
  if (lower.includes("refund")) return "event-timeline__dot--refund";
  if (lower.includes("dispute")) return "event-timeline__dot--dispute";
  if (
    lower.includes("winner") ||
    lower.includes("payment") ||
    lower.includes("transfer") ||
    lower.includes("settle")
  ) {
    return "event-timeline__dot--settlement";
  }
  return "";
}

/**
 * Chronological Auction Event History Timeline (Mock / Simulated UI)
 */
export default function EventTimeline({ events = [] }) {
  return (
    <section className="panel event-timeline" aria-labelledby="event-timeline-heading">
      <div className="event-timeline__header">
        <div>
          <h2 id="event-timeline-heading" className="event-timeline__title">
            Auction Event Timeline
          </h2>
          <p className="event-timeline__subtitle">
            Chronological lifecycle log for this auction.
          </p>
        </div>
        <span className="event-timeline__badge">Mock Event Log (Not On-Chain)</span>
      </div>

      {events.length === 0 ? (
        <div className="event-timeline__empty">
          No simulated events recorded for this auction yet.
        </div>
      ) : (
        <ol className="event-timeline__list">
          {events.map((ev, idx) => {
            const title = ev.name || ev.type || "Auction Event";
            const description = ev.description || ev.summary || "";
            const dotClass = getCategoryClass(ev.category, title);

            return (
              <li key={ev.id || `${title}-${idx}`} className="event-timeline__item">
                <div className="event-timeline__rail" aria-hidden="true">
                  <span className={`event-timeline__dot ${dotClass}`} />
                  <span className="event-timeline__line" />
                </div>
                <div className="event-timeline__body">
                  <div className="event-timeline__row">
                    <span className="event-timeline__name">{title}</span>
                    {ev.timestamp && (
                      <time className="event-timeline__time">{ev.timestamp}</time>
                    )}
                  </div>
                  {description && (
                    <p className="event-timeline__summary">{description}</p>
                  )}
                  {(ev.actor || ev.reference) && (
                    <div className="event-timeline__meta">
                      {ev.actor && <span>Actor: {ev.actor}</span>}
                      {ev.reference && <span>Ref: {ev.reference}</span>}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
