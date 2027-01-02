import { memo } from "react";
import { RotateCcw } from "lucide-react";
import { t } from "./i18n";

export type Light = { exposure: number; shadows: number };
const neutral: Light = { exposure: 0, shadows: 0 };

function curve(map: (value: number) => number) {
  return Array.from({ length: 256 }, (_, i) => map(i / 255).toFixed(5)).join(
    " ",
  );
}

function RGBTable({ values }: { values: string }) {
  return (
    <feComponentTransfer>
      <feFuncR type="table" tableValues={values} />
      <feFuncG type="table" tableValues={values} />
      <feFuncB type="table" tableValues={values} />
    </feComponentTransfer>
  );
}

// Work on the clipped viewport, even at 100% zoom. Keep sRGB precision in
// the darkest tones by folding the two conversions into the exposure table.
export const LightFilter = memo(function LightFilter({
  id,
  light,
}: {
  id: string;
  light: Light;
}) {
  const { exposure, shadows } = light;
  const gain = 2 ** exposure;
  const amount = shadows / 100;
  const strength = amount > 0 ? 3 * amount : -0.85 * amount;
  return (
    <filter
      id={id}
      x="0"
      y="0"
      width="100%"
      height="100%"
      colorInterpolationFilters="sRGB"
    >
      {shadows !== 0 && (
        <>
          <feColorMatrix
            type="matrix"
            values="
        .2126 .7152 .0722 0 0
        .2126 .7152 .0722 0 0
        .2126 .7152 .0722 0 0
        0 0 0 1 0"
          />
          {/* Apply the same gain to all channels. Fade it out toward highlights. */}
          <RGBTable
            values={curve((y) =>
              amount > 0 ? (1 - y) ** 5 : 1 - (1 - y) ** 5,
            )}
          />
          <feComposite
            in2="SourceGraphic"
            operator="arithmetic"
            k1={strength}
            k3={amount > 0 ? 1 : 1 - strength}
          />
        </>
      )}
      {exposure !== 0 && (
        <RGBTable
          values={curve((x) => {
            const linear =
              x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
            const adjusted = Math.min(1, linear * gain);
            return adjusted <= 0.0031308
              ? 12.92 * adjusted
              : 1.055 * adjusted ** (1 / 2.4) - 0.055;
          })}
        />
      )}
    </filter>
  );
});

export function LightControls({
  light = neutral,
  change,
}: {
  light?: Light;
  change: (value: Light) => void;
}) {
  return (
    <section
      className="lightControls"
      id="preview-light"
      aria-label={t("lightAdjust")}
      onKeyDown={(e) => {
        if (
          e.target instanceof HTMLInputElement &&
          [
            "ArrowLeft",
            "ArrowRight",
            "ArrowUp",
            "ArrowDown",
            "Home",
            "End",
            "PageUp",
            "PageDown",
            " ",
          ].includes(e.key)
        )
          e.stopPropagation();
      }}
    >
      {(["exposure", "shadows"] as const).map((key) => {
        const value = light[key];
        const ev = key === "exposure";
        const limit = ev ? 3 : 100;
        const signed = (value > 0 ? "+" : "") + value.toFixed(ev ? 1 : 0);
        const display = ev ? t("ev", { value: signed }) : signed;
        const position = 50 + (50 * value) / limit;
        const start = Math.min(50, position);
        const end = Math.max(50, position);
        return (
          <label key={key}>
            <span>{t(key)}</span>
            <input
              type="range"
              aria-label={t(key)}
              aria-valuetext={display}
              min={-limit}
              max={limit}
              step={ev ? 0.1 : 1}
              value={value}
              style={{
                background: `linear-gradient(to right, #606369 ${start}%, var(--accent) ${start}% ${end}%, #606369 ${end}%) center / 100% 4px no-repeat`,
              }}
              onChange={(e) =>
                change({ ...light, [key]: e.currentTarget.valueAsNumber })
              }
              onPointerUp={(e) => e.currentTarget.blur()}
              onDoubleClick={() => change({ ...light, [key]: 0 })}
            />
            <span className="lightValue">{display}</span>
          </label>
        );
      })}
      <button
        title={t("resetLight")}
        aria-label={t("resetLight")}
        disabled={light === neutral}
        onClick={() => change(neutral)}
      >
        <RotateCcw />
      </button>
    </section>
  );
}
