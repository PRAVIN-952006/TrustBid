export default function PhaseBadge({ phase = "COMMIT" }) {
  const name = phase.trim().toUpperCase();

  return (
    <span className="phase-badge" data-phase={name}>
      {name}
    </span>
  );
}
