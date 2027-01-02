import rolexImage from "../assets/auctions/rolex.webp";
import usedCarImage from "../assets/auctions/used-car.webp";
import digitalArtImage from "../assets/auctions/digital-art.webp";
import vintageLensImage from "../assets/auctions/vintage-lens.webp";

// Set the deadlines once per session so switching filters or navigating
// between Explore Auctions and Auction Detail never restarts the countdown.
export const SESSION_START_SECONDS = Math.floor(Date.now() / 1000);

export const MOCK_AUCTIONS = [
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
