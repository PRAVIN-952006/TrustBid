import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import AuctionCard from "../components/AuctionCard";
import { MOCK_AUCTIONS } from "../data/mockAuctions";
import "./HomePage.css";

const PHASE_FILTERS = ["ALL", "COMMIT", "REVEAL", "SETTLED", "DISPUTED"];

function normalizePhase(phase) {
  return String(phase ?? "").trim().toUpperCase();
}

function formatPhaseLabel(phase) {
  return phase.charAt(0) + phase.slice(1).toLowerCase();
}

/**
 * Explore Auctions Dashboard
 */
export default function HomePage() {
  const [filter, setFilter] = useState("ALL");
  const allFilterRef = useRef(null);
  const filtered =
    filter === "ALL"
      ? MOCK_AUCTIONS
      : MOCK_AUCTIONS.filter((auction) => normalizePhase(auction.phase) === filter);

  function handleResetFilter() {
    setFilter("ALL");
    allFilterRef.current?.focus();
  }

  const filterLabel = formatPhaseLabel(filter);
  const announcement =
    MOCK_AUCTIONS.length === 0
      ? "No sample auctions available"
      : filtered.length === 0
        ? `No auctions found for ${filterLabel} phase`
        : `Showing ${filtered.length} ${filtered.length === 1 ? "auction" : "auctions"} for ${filterLabel}`;

  return (
    <section className="explore-page" aria-labelledby="explore-heading">
      <div className="explore-header">
        <div className="explore-header-copy">
          <h1 id="explore-heading">Explore Auctions</h1>
          <p className="explore-subtitle">These sample auctions show how sealed bidding works.</p>
        </div>
        <Link to="/create" className="btn-primary explore-create-link">
          + Create Auction
        </Link>
      </div>

      <div className="explore-filters" role="group" aria-label="Auction phase">
        {PHASE_FILTERS.map((tab) => (
          <button
            key={tab}
            ref={tab === "ALL" ? allFilterRef : undefined}
            type="button"
            className="btn-secondary explore-filter-btn"
            aria-pressed={filter === tab}
            onClick={() => setFilter(tab)}
          >
            {formatPhaseLabel(tab)}
          </button>
        ))}
      </div>

      <p className="explore-sr-only" aria-live="polite">
        {announcement}
      </p>

      <div className="explore-grid">
        {MOCK_AUCTIONS.length === 0 ? (
          <div className="explore-empty">
            <h2>No sample auctions available</h2>
          </div>
        ) : filtered.length === 0 ? (
          <div className="explore-empty">
            <h2>No auctions found</h2>
            <p>There are no auctions in this phase right now.</p>
            <button
              type="button"
              className="btn-secondary explore-reset-btn"
              onClick={handleResetFilter}
            >
              Show all auctions
            </button>
          </div>
        ) : (
          filtered.map((auction) => <AuctionCard key={auction.id} auction={auction} />)
        )}
      </div>
    </section>
  );
}
