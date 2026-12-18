import { useEffect, useState } from "react";

function secondsLeft(deadline) {
  return Math.max(0, deadline - Math.floor(Date.now() / 1000));
}

function Timer({ deadline }) {
  const [remaining, setRemaining] = useState(() => secondsLeft(deadline));

  useEffect(() => {
    // Read the clock on every tick so a background tab can catch up.
    let timeout;
    function tick() {
      const left = secondsLeft(deadline);
      setRemaining(left);
      if (left > 0) timeout = setTimeout(tick, 1000 - (Date.now() % 1000));
    }
    tick();
    return () => clearTimeout(timeout);
  }, [deadline]);

  const parts = [Math.floor(remaining / 3600), Math.floor(remaining / 60) % 60, remaining % 60];
  return <span role="timer">{parts.map((part) => String(part).padStart(2, "0")).join(":")}</span>;
}

// Unix deadlines are expressed in seconds, like the auction contract timestamps.
export default function CountdownTimer({ deadline, label = "Remaining" }) {
  const end = Number.isSafeInteger(deadline) ? deadline : 0;
  return (
    <span className="countdown">
      {label}
      <Timer key={end} deadline={end} />
    </span>
  );
}
