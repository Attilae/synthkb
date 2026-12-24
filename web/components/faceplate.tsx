/** A blank Eurorack panel. The proportions are real: 1 HP is 5.08 mm of 128.5 mm. */
export function Faceplate({
  hp,
  className,
  align,
}: {
  hp: number;
  className?: string;
  /** Where a panel too wide for its box goes, as in preserveAspectRatio. */
  align?: string;
}) {
  const width = hp * 5.08;
  const screws = width < 12 ? [width / 2] : [6, width - 6];
  return (
    <svg
      viewBox={`0 0 ${width} 128.5`}
      preserveAspectRatio={align}
      aria-hidden="true"
      className={className}
    >
      <rect width={width} height="128.5" rx="1" className="fill-surface stroke-foreground" />
      {screws.flatMap((x) =>
        [5, 123.5].map((y) => (
          <circle key={`${x} ${y}`} cx={x} cy={y} r="2.4" className="fill-control-dark" />
        )),
      )}
    </svg>
  );
}
