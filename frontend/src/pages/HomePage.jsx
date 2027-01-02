import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import AuctionCard from "../components/AuctionCard";
import rolexImage from "../assets/auctions/rolex.webp";
import usedCarImage from "../assets/auctions/used-car.webp";
import digitalArtImage from "../assets/auctions/digital-art.webp";
import vintageLensImage from "../assets/auctions/vintage-lens.webp";
import "./HomePage.css";

const PHASE_FILTERS = ["ALL", "COMMIT", "REVEAL", "SETTLED", "DISPUTED"];

// Set the deadlines once so switching filters doesn't restart the countdown.
const SESSION_START_SECONDS = Math.floor(Date.now() / 1000);

const MOCK_AUCTIONS = [
  {
    id: 1,
    title: "Rare Rolex Submariner (1968)",
    seller: "0xAlice...91c2",
    tokenId: 14,
    phase: "COMMIT",
    startPrice: "2.00 ETH",
    minDeposit: "0.50 ETH",
    cid: "QmX9a...4k2P",
    image: rolexImage,
    imageAlt: "Vintage 1968 stainless steel diver watch on a dark slate pedestal",
    commitDeadline: SESSION_START_SECONDS + 4 * 3600 + 25 * 60 + 30,
  },
  {
    id: 2,
    title: "2021 Used Car Inspection Lot",
    seller: "0xMotor...44a1",
    tokenId: 11,
    phase: "REVEAL",
    startPrice: "18.00 ETH",
    minDeposit: "2.00 ETH",
    cid: "QmP3...8mR1",
    image: usedCarImage,
    imageAlt: "Silver 2021 sedan parked in a paved outdoor inspection lot",
    revealDeadline: SESSION_START_SECONDS + 1 * 3600 + 12 * 60 + 8,
  },
  {
    id: 3,
    title: "Genesis Digital Artwork #04",
    seller: "0xStudio...22d8",
    tokenId: 8,
    phase: "SETTLED",
    startPrice: "1.50 ETH",
    minDeposit: "0.25 ETH",
    cid: "QmA7...2zW9",
    image: digitalArtImage,
    imageAlt: "Abstract 3D geometric crystal prism artwork in emerald and mint tones",
  },
  {
    id: 4,
    title: "Leica M3 Vintage Lens",
    seller: "0x9aF0...77d2",
    tokenId: 9,
    phase: "DISPUTED",
    startPrice: "1.20 ETH",
    minDeposit: "0.30 ETH",
    cid: "QmD5...7vN3",
    image: vintageLensImage,
    imageAlt: "Classic silver and black vintage rangefinder camera lens on a matte dark surface",
  },
];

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
