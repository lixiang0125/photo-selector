use crate::catalog::{File, Result};
use exif::{Exif, In, Tag, Value};
use serde::Serialize;
use std::io::BufReader;

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Metadata {
    camera: Option<String>,
    lens: Option<String>,
    iso: Option<u32>,
    focal: Option<f64>,
    equivalent: Option<u32>,
    aperture: Option<f64>,
    seconds: Option<f64>,
    bias: Option<f64>,
    taken: Option<String>,
}

fn parse(exif: &Exif) -> Metadata {
    let field = |tag| exif.get_field(tag, In::PRIMARY).map(|f| &f.value);
    let text = |tag| {
        let Value::Ascii(values) = field(tag)? else {
            return None;
        };
        let s = String::from_utf8_lossy(values.first()?).trim().to_owned();
        (!s.is_empty()).then_some(s)
    };
    let uint = |tag| field(tag)?.get_uint(0).filter(|n| *n > 0);
    let number = |tag| {
        let value = match field(tag)? {
            Value::Rational(v) => v.first()?.to_f64(),
            Value::SRational(v) => v.first()?.to_f64(),
            _ => return None,
        };
        value.is_finite().then_some(value)
    };
    let positive = |tag| number(tag).filter(|v| *v > 0.);
    let camera = match (text(Tag::Make), text(Tag::Model)) {
        (Some(make), Some(model)) if !model.to_lowercase().starts_with(&make.to_lowercase()) => {
            Some(format!("{make} {model}"))
        }
        (make, model) => model.or(make),
    };
    let iso = uint(Tag::PhotographicSensitivity)
        .filter(|v| *v != 65535)
        .or_else(|| uint(Tag::ISOSpeed))
        .or_else(|| uint(Tag::RecommendedExposureIndex))
        .or_else(|| uint(Tag::StandardOutputSensitivity));
    Metadata {
        camera,
        lens: text(Tag::LensModel),
        iso,
        focal: positive(Tag::FocalLength),
        equivalent: uint(Tag::FocalLengthIn35mmFilm),
        aperture: positive(Tag::FNumber).or_else(|| {
            number(Tag::ApertureValue)
                .map(|v| 2f64.powf(v / 2.))
                .filter(|n| n.is_finite() && *n > 0.)
        }),
        seconds: positive(Tag::ExposureTime).or_else(|| {
            number(Tag::ShutterSpeedValue)
                .map(|v| 2f64.powf(-v))
                .filter(|n| n.is_finite() && *n > 0.)
        }),
        bias: number(Tag::ExposureBiasValue),
        taken: text(Tag::DateTimeOriginal).map(|s| s.replacen(':', "-", 2)),
    }
}

pub fn read(file: &File) -> Result<Metadata> {
    if File::read(&file.path)? != *file {
        return Err(crate::i18n::t("changed").into());
    }
    let mut stream = BufReader::new(std::fs::File::open(&file.path).map_err(|e| e.to_string())?);
    // Stop at the EXIF segment. Never decode pixels or read the companion RAW.
    match exif::Reader::new().read_from_container(&mut stream) {
        Ok(metadata) => Ok(parse(&metadata)),
        Err(exif::Error::NotFound(_)) => Ok(Metadata::default()),
        Err(_) => Err(crate::i18n::t("exifError").to_owned()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_camera_settings_and_rejects_stale_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("photo.jpg");
        let mut jpeg = vec![0xff, 0xd8];
        jpeg.extend_from_slice(&include!("../../tests/sample-exif.rs"));
        jpeg.extend_from_slice(&[0xff, 0xd9]);
        std::fs::write(&path, jpeg).unwrap();
        let file = File::read(&path).unwrap();
        let meta = read(&file).unwrap();
        assert_eq!(meta.camera.as_deref(), Some("Example Camera"));
        assert_eq!(meta.lens.as_deref(), Some("24-70mm F2.8"));
        assert_eq!(meta.iso, Some(800));
        assert_eq!(meta.focal, Some(50.0));
        assert_eq!(meta.equivalent, Some(75));
        assert_eq!(meta.aperture, Some(2.8));
        assert_eq!(meta.seconds, Some(0.002));
        assert_eq!(meta.bias, Some(-1. / 3.));
        assert_eq!(meta.taken.as_deref(), Some("2026-05-12 14:32:09"));
        std::fs::write(&path, [0xff, 0xd8, 0xff, 0xd9]).unwrap();
        assert!(read(&file).is_err());
        assert!(read(&File::read(&path).unwrap()).unwrap().camera.is_none());
    }
}
