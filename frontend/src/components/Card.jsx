export default function Card({ className = "", ...props }) {
  return <div className={`panel card ${className}`.trim()} {...props} />;
}
