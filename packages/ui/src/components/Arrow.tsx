interface Props {
  deg: number;
  size?: number;
  title?: string;
}

export function Arrow({ deg, size = 14, title }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      style={{ transform: `rotate(${deg}deg)`, verticalAlign: "middle" }}
      aria-label={title}
    >
      {title && <title>{title}</title>}
      <path d="M8 2 L12.5 13 L8 10.5 L3.5 13 Z" fill="currentColor" />
    </svg>
  );
}
