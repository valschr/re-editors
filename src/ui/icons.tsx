// STUB — replaced by inlined Lucide icons (ISC licence). Keep the export shape:
// each icon is a component taking optional { size?: number; class?: string }.
export interface IconProps {
  size?: number;
  class?: string;
}

export function ChevronDown({ size = 16, class: cls }: IconProps) {
  return (
    <svg
      class={cls}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}
