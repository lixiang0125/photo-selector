import { ChevronUp } from "lucide-react";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { t } from "./i18n";

type Metadata = {
  camera?: string;
  lens?: string;
  iso?: number;
  focal?: number;
  equivalent?: number;
  aperture?: number;
  seconds?: number;
  bias?: number;
  taken?: string;
};

function shutter(s: number) {
  const inverse = 1 / s;
  return s < 1 && Math.abs(inverse - Math.round(inverse)) < 0.01
    ? "1/" + Math.round(inverse)
    : Number(s.toPrecision(4));
}

export default function ExifPanel({
  id,
  collapse,
  dimensions,
}: {
  id: string;
  collapse: () => void;
  dimensions?: [number, number];
}) {
  const [data, setData] = useState<Metadata | null>();
  useEffect(() => {
    let live = true;
    invoke<Metadata>("photo_metadata", { id })
      .then((value) => {
        if (live) setData(value ?? {});
      })
      .catch(() => {
        if (live) setData(null);
      });
    return () => {
      live = false;
    };
  }, [id]);
  const m = data ?? {};
  const focal = m.focal ? t("mm", { value: +m.focal.toFixed(1) }) : "";
  const equivalent =
    m.equivalent && m.equivalent !== m.focal
      ? t("equivalent", { value: m.equivalent })
      : "";
  const rows = [
    [
      t("resolution"),
      dimensions &&
        t("dimensions", { width: dimensions[0], height: dimensions[1] }),
    ],
    [t("camera"), m.camera],
    [t("lens"), m.lens],
    [t("focal"), [focal, equivalent].filter(Boolean).join(" · ")],
    [
      t("exifBias"),
      m.bias != null
        ? t("ev", {
            value: (m.bias > 0 ? "+" : "") + Number(m.bias.toFixed(2)),
          })
        : null,
    ],
    [t("taken"), m.taken],
  ];
  const exposure = [
    m.aperture && t("fStop", { value: +m.aperture.toFixed(1) }),
    m.seconds && t("seconds", { value: shutter(m.seconds) }),
    m.iso && t("iso", { value: m.iso }),
  ].filter(Boolean);
  return (
    <section id="exif-details" className="exif" aria-label={t("exif")}>
      <button
        className="exif-collapse"
        title={t("collapseExif")}
        aria-label={t("collapseExif")}
        onClick={collapse}
      >
        <ChevronUp />
      </button>
      {exposure.length > 0 && (
        <div className="exposure">
          {exposure.map((v) => (
            <b key={v}>{v}</b>
          ))}
        </div>
      )}
      <dl>
        {rows.map(([label, value]) =>
          value ? (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
      {data === null ? (
        <small>{t("exifError")}</small>
      ) : data === undefined ? (
        <small>{t("exifLoading")}</small>
      ) : (
        !exposure.length &&
        !rows.slice(1).some(([, value]) => value) && (
          <small>{t("noExif")}</small>
        )
      )}
    </section>
  );
}
