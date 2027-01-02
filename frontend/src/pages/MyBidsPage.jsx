/**
 * My Bids, Local Secret Vault, Won NFTs & Refunds
 *
 * This page renders the Secret Vault: the bid secrets saved in this browser for
 * the connected wallet, a one-click JSON backup download and a verified restore
 * importer. Won NFTs and refund claims arrive with a later issue.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ethers } from "ethers";
import { useWeb3 } from "../context/Web3Context";
import {
  SECRET_VAULT_STORAGE_KEY,
  buildSecretBackup,
  filterBidSecretsByWallet,
  readSecretVault,
  restoreSecretBackup,
} from "../services/secretVault";
import "./MyBidsPage.css";

const AUCTION_HOUSE_ADDRESS = import.meta.env.VITE_AUCTION_HOUSE_ADDRESS || null;
const NO_REVEALED_SECRETS = new Set();

function shortenAddress(address) {
  if (!address || address.length < 10) {
    return address || "";
  }
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function formatBidEth(bidAmountWei) {
  try {
    const formatted = ethers.formatEther(BigInt(bidAmountWei));
    return formatted.includes(".") ? formatted.replace(/\.?0+$/, "") : formatted;
  } catch {
    return "—";
  }
}

function formatTimestamp(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return "Unknown time";
  }
  return date.toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function secretFieldId(entry) {
  return `vault-secret-${[entry.bidder, entry.auctionId, entry.chainId ?? "none", entry.auctionHouse ?? "none"]
    .join("-")
    .replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

function LockIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="4.5" y="10" width="15" height="10.5" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 10V7.5a4 4 0 0 1 8 0V10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="12" cy="15.2" r="1.4" fill="currentColor" />
    </svg>
  );
}

export default function MyBidsPage() {
  const {
    account,
    chainId,
    currentNetworkName,
    expectedNetworkName,
    isConnected,
    isConnecting,
    isWrongNetwork,
    isSwitchingNetwork,
    connectWallet,
    switchNetwork,
  } = useWeb3();

  const [vault, setVault] = useState(() => readSecretVault());
  const [revealState, setRevealState] = useState({ account: null, ids: new Set() });
  const [notice, setNotice] = useState(null);
  const [isRestoring, setIsRestoring] = useState(false);
  const fileInputRef = useRef(null);

  const refreshVault = useCallback(() => {
    setVault(readSecretVault());
  }, []);

  // Revealed passphrases belong to one wallet only: a switch or disconnect
  // starts from hidden again without keeping the previous wallet's secrets.
  const revealed = revealState.account === account ? revealState.ids : NO_REVEALED_SECRETS;

  // Keep the vault in sync when another tab saves or restores a secret.
  useEffect(() => {
    function handleStorage(event) {
      if (event.key === null || event.key === SECRET_VAULT_STORAGE_KEY) {
        refreshVault();
      }
    }
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [refreshVault]);

  const walletEntries = useMemo(
    () =>
      filterBidSecretsByWallet(vault.entries, account, {
        chainId,
        auctionHouse: AUCTION_HOUSE_ADDRESS,
      }),
    [vault, account, chainId]
  );

  const toggleSecret = (entry) => {
    const id = secretFieldId(entry);
    setRevealState((current) => {
      const next = new Set(current.account === account ? current.ids : []);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return { account, ids: next };
    });
  };

  const handleDownload = () => {
    const result = buildSecretBackup({
      bidder: account,
      chainId,
      auctionHouse: AUCTION_HOUSE_ADDRESS,
      entries: vault.entries,
    });

    if (!result.ok) {
      setNotice({ tone: "error", message: result.message });
      return;
    }

    try {
      const blob = new Blob([result.json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = result.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice({
        tone: "success",
        message: `Backup downloaded with ${result.count} saved secret${
          result.count === 1 ? "" : "s"
        }. The file is plain text: keep it private.`,
      });
    } catch {
      setNotice({
        tone: "error",
        message: "The browser blocked the download. Allow downloads for this site and try again.",
      });
    }
  };

  const handleRestore = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }

    setIsRestoring(true);
    try {
      const text = await file.text();
      const result = restoreSecretBackup(text);
      refreshVault();
      setNotice({
        tone: result.ok ? (result.conflicts.length > 0 ? "warning" : "success") : "error",
        message: result.message,
      });
    } catch {
      setNotice({
        tone: "error",
        message: "That file could not be read. Choose a TrustBid secret vault .json backup.",
      });
    } finally {
      setIsRestoring(false);
    }
  };

  const handleCopy = async (entry) => {
    try {
      await navigator.clipboard.writeText(entry.secret);
      setNotice({
        tone: "success",
        message: "Secret passphrase copied. Clear your clipboard once it is pasted into the reveal form.",
      });
    } catch {
      setNotice({
        tone: "error",
        message: "The browser blocked clipboard access. Reveal the passphrase and copy it by hand.",
      });
    }
  };

  const noticeRole = notice?.tone === "error" ? "alert" : "status";

  return (
    <div className="vault-page">
      <header className="vault-heading">
        <h1>My Bids and Secret Vault</h1>
        <p>
          Track your sealed-bid commitments and keep the private reveal phrases that stay in this
          browser.
        </p>
      </header>

      {notice && (
        <p className={`vault-notice vault-notice--${notice.tone}`} role={noticeRole}>
          {notice.message}
        </p>
      )}

      <section className="panel vault-card" aria-labelledby="vault-title">
        <div className="vault-card__header">
          <div className="vault-card__title">
            <span className="vault-lock" aria-hidden="true">
              <LockIcon />
            </span>
            <div>
              <h2 id="vault-title">Your Secret Vault</h2>
              <p>Stored locally in this browser for reveal-phase verification.</p>
            </div>
          </div>
          <button
            type="button"
            className="btn-primary vault-download"
            onClick={handleDownload}
            disabled={!isConnected || walletEntries.length === 0 || vault.unreadable}
          >
            <span aria-hidden="true">↓</span> Download Secret Backup (.json)
          </button>
        </div>

        <p className="vault-warning" role="note">
          <span aria-hidden="true">⚠</span>
          <span>
            <strong>Private data.</strong> Saved secrets and exported <code>.json</code> backups are
            stored in plain text. Never share them with anyone, and keep the backup file somewhere
            only you can open.
          </span>
        </p>

        {!vault.available && (
          <p className="vault-blocked" role="alert">
            {vault.message}
          </p>
        )}

        {vault.unreadable && (
          <div className="vault-blocked" role="alert">
            <p>
              <strong>Saved vault data could not be read.</strong> {vault.message} Saving and
              restoring are blocked so nothing already stored is lost.
            </p>
            {vault.raw && (
              <details>
                <summary>Show the stored data</summary>
                <pre>{vault.raw}</pre>
              </details>
            )}
          </div>
        )}

        {!vault.unreadable && vault.invalidCount > 0 && (
          <p className="vault-warning vault-warning--muted" role="status">
            {vault.invalidCount} stored vault {vault.invalidCount === 1 ? "record" : "records"} could
            not be read and {vault.invalidCount === 1 ? "is" : "are"} being kept untouched.
          </p>
        )}

        {!isConnected ? (
          <div className="vault-connect">
            <p>Connect your wallet to see the bid secrets saved for it on this device.</p>
            <button
              type="button"
              className="btn-primary"
              onClick={connectWallet}
              disabled={isConnecting}
            >
              {isConnecting ? "Connecting..." : "Connect wallet"}
            </button>
          </div>
        ) : (
          <>
            <div className="vault-wallet">
              <span className="vault-wallet__address" title={account}>
                {shortenAddress(account)}
              </span>
              <span>{currentNetworkName}</span>
              <span>
                {walletEntries.length} saved secret{walletEntries.length === 1 ? "" : "s"}
              </span>
            </div>

            {isWrongNetwork && (
              <p className="vault-warning vault-warning--muted" role="status">
                Your wallet is on {currentNetworkName}. This app expects {expectedNetworkName}, so
                secrets saved on other networks are hidden.{" "}
                <button
                  type="button"
                  className="vault-link"
                  onClick={switchNetwork}
                  disabled={isSwitchingNetwork}
                >
                  {isSwitchingNetwork ? "Switching..." : "Switch network"}
                </button>
              </p>
            )}

            {walletEntries.length === 0 ? (
              <p className="vault-empty">
                No saved secrets for this wallet yet. A sealed bid saved from the commit form appears
                here, and an exported backup can be restored below.
              </p>
            ) : (
              <ul className="vault-entries">
                {walletEntries.map((entry) => {
                  const fieldId = secretFieldId(entry);
                  const isShown = revealed.has(fieldId);
                  return (
                    <li className="vault-entry" key={fieldId}>
                      <div className="vault-entry__main">
                        <h3>Auction #{entry.auctionId}</h3>
                        <p className="vault-entry__bid">
                          {formatBidEth(entry.bidAmountWei)} ETH
                        </p>
                        <p className="vault-entry__meta">
                          <span>{entry.bidAmountWei} Wei</span>
                          {entry.chainId !== null && <span>Chain {entry.chainId}</span>}
                          <span>Saved {formatTimestamp(entry.timestamp)}</span>
                        </p>
                        <p className="vault-entry__commitment">
                          <span>Commitment</span>
                          <code title={entry.commitment}>{entry.commitment}</code>
                        </p>
                      </div>
                      <div className="vault-entry__secret">
                        <label htmlFor={fieldId}>Secret passphrase</label>
                        <div className="vault-secret-field">
                          <input
                            id={fieldId}
                            type={isShown ? "text" : "password"}
                            value={entry.secret}
                            readOnly
                            spellCheck={false}
                            autoComplete="off"
                          />
                          <button
                            type="button"
                            aria-controls={fieldId}
                            aria-pressed={isShown}
                            aria-label={isShown ? "Hide secret passphrase" : "Show secret passphrase"}
                            onClick={() => toggleSecret(entry)}
                          >
                            {isShown ? "Hide" : "Show"}
                          </button>
                        </div>
                        <button
                          type="button"
                          className="btn-secondary vault-copy"
                          onClick={() => handleCopy(entry)}
                        >
                          Copy secret
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}

        <div className="vault-restore">
          <div>
            <h3>Restore from backup</h3>
            <p>
              Import a <code>.json</code> file exported from this vault. Every entry is checked
              against its commitment hash, and a secret that differs from one already saved for the
              same auction is left untouched.
            </p>
          </div>
          <input
            ref={fileInputRef}
            id="vault-restore-input"
            className="vault-file-input"
            type="file"
            accept="application/json,.json"
            onChange={handleRestore}
            disabled={isRestoring || vault.unreadable}
          />
          <label
            htmlFor="vault-restore-input"
            className="btn-secondary vault-restore__button"
            aria-disabled={isRestoring || vault.unreadable}
          >
            {isRestoring ? "Restoring..." : "Choose backup file"}
          </label>
        </div>
      </section>
    </div>
  );
}
