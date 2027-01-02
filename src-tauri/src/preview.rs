use crate::catalog::{File, Photo, Result};
use std::{fs, io::Cursor, path::Path};
use turbojpeg::{Decompressor, Image, PixelFormat, ScalingFactor, Subsamp};

// Keep only orientation in the cached JPEG. The WebView applies it as it does for originals.
pub(crate) fn thumbnail(data: &[u8], edge: usize) -> Result<Vec<u8>> {
    let mut decoder = Decompressor::new().map_err(|e| e.to_string())?;
    let header = decoder.read_header(data).map_err(|e| e.to_string())?;
    let max = header.width.max(header.height);
    if max <= edge {
        return Ok(data.to_vec());
    }
    let scale = ScalingFactor::new((edge * 8).div_ceil(max).clamp(1, 8), 8);
    decoder
        .set_scaling_factor(scale)
        .map_err(|e| e.to_string())?;
    let header = header.scaled(scale);
    let (w, h) = (header.width, header.height);
    if w * h > 16_000_000 {
        return Err(crate::i18n::t("tooLarge").into());
    }
    let mut img = Image {
        pixels: vec![0; 3 * w * h],
        width: w,
        height: h,
        pitch: w * 3,
        format: PixelFormat::RGB,
    };
    decoder
        .decompress(data, img.as_deref_mut())
        .map_err(|e| e.to_string())?;
    let jpg =
        turbojpeg::compress(img.as_deref(), 89, Subsamp::Sub2x2).map_err(|e| e.to_string())?;
    let orientation = exif::Reader::new()
        .read_from_container(&mut Cursor::new(data))
        .ok()
        .and_then(|e| {
            e.get_field(exif::Tag::Orientation, exif::In::PRIMARY)?
                .value
                .get_uint(0)
        })
        .unwrap_or(1);
    let mut out = Vec::with_capacity(jpg.len() + 36);
    out.extend_from_slice(&jpg[..2]);
    if (2..=8).contains(&orientation) {
        out.extend_from_slice(
            b"\xff\xe1\x00\x22Exif\0\0MM\x00\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0",
        );
        out.push(orientation as u8);
        out.extend_from_slice(&[0; 6]);
    }
    out.extend_from_slice(&jpg[2..]);
    Ok(out)
}

pub fn load(p: &Photo, dir: &Path, edge: usize, cache: bool) -> Result<Vec<u8>> {
    if File::read(&p.jpg.path)? != p.jpg {
        return Err(crate::i18n::t("changed").into());
    }
    let path = dir.join(format!("{}-{edge}.jpg", p.id));
    if cache
        && edge != 0
        && let Ok(data) = fs::read(&path)
    {
        return Ok(data);
    }
    if p.jpg.size > 256 * 1024 * 1024 {
        return Err(crate::i18n::t("fileTooLarge").into());
    }
    let data = fs::read(&p.jpg.path).map_err(|e| e.to_string())?;
    if edge == 0 {
        return Ok(data);
    }
    let out = thumbnail(&data, edge)?;
    if cache {
        let tmp = path.with_extension("tmp");
        if fs::write(&tmp, &out).is_ok() {
            let _ = fs::rename(tmp, path);
        }
    }
    Ok(out)
}

pub fn trim(dir: &Path, limit: u64) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<_> = entries
        .flatten()
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            Some((m.modified().ok()?, m.len(), e.path()))
        })
        .collect();
    files.sort_unstable();
    let mut used: u64 = files.iter().map(|e| e.1).sum();
    for (_, size, path) in files {
        if used <= limit {
            break;
        }
        if fs::remove_file(path).is_ok() {
            used -= size
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scales_in_decoder() {
        let img = Image {
            pixels: vec![150; 3 * 6000 * 4000],
            width: 6000,
            height: 4000,
            pitch: 18000,
            format: PixelFormat::RGB,
        };
        let jpg = turbojpeg::compress(img.as_deref(), 90, Subsamp::Sub2x2).unwrap();
        let small = thumbnail(&jpg, 720).unwrap();
        let h = turbojpeg::read_header(&small).unwrap();
        assert_eq!((h.width, h.height), (750, 500));
        assert!(thumbnail(b"bad jpeg", 720).is_err());
    }
}

#[cfg(test)]
mod large_tests {
    use super::*;
    #[test]
    fn landscape_portrait_and_exif_at_66mp() {
        for (w, h) in [(9984, 6656), (6656, 9984)] {
            let img = Image {
                pixels: vec![97; w * h],
                width: w,
                height: h,
                pitch: w,
                format: PixelFormat::GRAY,
            };
            let data = turbojpeg::compress(img.as_deref(), 90, Subsamp::Gray).unwrap();
            let mut jpg = data.to_vec();
            let app1=b"\xff\xe1\x00\x22Exif\0\0II\x2a\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0";
            jpg.splice(2..2, app1.iter().copied());
            let small = thumbnail(&jpg, 1248).unwrap();
            let header = turbojpeg::read_header(&small).unwrap();
            assert_eq!((header.width, header.height), (w / 8, h / 8));
            let tags = exif::Reader::new()
                .read_from_container(&mut Cursor::new(small))
                .unwrap();
            assert_eq!(
                tags.get_field(exif::Tag::Orientation, exif::In::PRIMARY)
                    .unwrap()
                    .value
                    .get_uint(0),
                Some(6)
            );
        }
    }
}
