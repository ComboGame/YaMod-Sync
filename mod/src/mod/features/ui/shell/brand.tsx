import logo from "../../../../../branding/icon.png?inline";

export function BrandMark({ className }: { className?: string }) {
  return <img alt="" className={className} src={logo} draggable={false} />;
}
