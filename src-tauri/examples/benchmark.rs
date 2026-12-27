#[allow(dead_code)]
#[path = "../src/i18n.rs"]
mod i18n;
// Reproducible local measurements. Only creates and reads synthetic files.
#[allow(dead_code)]
#[path = "../src/catalog.rs"]
mod catalog;
#[allow(dead_code)]
#[path = "../src/preview.rs"]
mod preview;
use std::{fs, thread, time::Instant};
use turbojpeg::{Image, PixelFormat, Subsamp};

fn main() {
    let d = tempfile::tempdir().unwrap();
    let cache = tempfile::tempdir().unwrap();
    let (w, h) = (9984, 6656);
    let mut pixels = vec![0u8; 3 * w * h];
    let mut seed = 42u32;
    for pixel in pixels.as_chunks_mut::<3>().0 {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        let sample = (seed >> 26) as u8;
        pixel.copy_from_slice(&[sample + 32, sample + 64, sample + 96]);
    }
    let jpeg = turbojpeg::compress(
        Image {
            pixels: &pixels,
            width: w,
            height: h,
            pitch: 3 * w,
            format: PixelFormat::RGB,
        },
        92,
        Subsamp::Sub2x2,
    )
    .unwrap();
    drop(pixels);
    println!(
        "Synthetic input {w}x{h} · {:.2} MB each",
        jpeg.len() as f64 / 1e6
    );
    for i in 0..10000 {
        let base = d.path().join(format!("DSC{i:05}"));
        fs::write(base.with_extension("ARW"), b"placeholder").unwrap();
        fs::write(
            base.with_extension("JPG"),
            if i < 9 { &jpeg[..] } else { &[] },
        )
        .unwrap();
        if i == 999 {
            let start = Instant::now();
            let album = catalog::scan(d.path().into(), false).unwrap();
            println!(
                "{} pairs scanned in {:?}",
                album.photos.len(),
                start.elapsed()
            );
        }
    }
    let start = Instant::now();
    let album = catalog::scan(d.path().into(), false).unwrap();
    println!(
        "{} pairs scanned in {:?}",
        album.photos.len(),
        start.elapsed()
    );
    for pass in 0..4 {
        let start = Instant::now();

        for chunk in album.photos[..9].chunks(4) {
            thread::scope(|group| {
                for p in chunk {
                    group.spawn(|| preview::load(p, cache.path(), 1248, true).unwrap());
                }
            });
        }

        println!(
            "9 JPEGs, {}: {:?}",
            if pass == 0 { "uncached" } else { "disk cache" },
            start.elapsed()
        );
    }
}
