// Generate a disposable 66 MP mixed-orientation roll. Never overwrite an existing directory.
use std::{fs, path::PathBuf};
use turbojpeg::{Image, PixelFormat, Subsamp};
fn main() {
    let dir = PathBuf::from(
        std::env::args()
            .nth(1)
            .expect("provide an unused destination"),
    );
    fs::create_dir(&dir).unwrap();
    for i in 0..3 {
        let (w, h) = if i == 1 { (6656, 9984) } else { (9984, 6656) };
        let mut img = Image {
            pixels: vec![0; 3 * w * h],
            width: w,
            height: h,
            pitch: 3 * w,
            format: PixelFormat::RGB,
        };
        for (y, row) in img.pixels.chunks_exact_mut(w * 3).enumerate() {
            for (x, pixel) in row.as_chunks_mut::<3>().0.iter_mut().enumerate() {
                let tint = if x % 512 < 8 || y % 512 < 8 { 42 } else { 0 };
                pixel.copy_from_slice(&[
                    (x * 160 / w) as u8 + 24 + tint,
                    (y * 160 / h) as u8 + 36 + tint,
                    120 + i * 30 + tint,
                ]);
            }
        }
        let data = turbojpeg::compress(img.as_deref(), 94, Subsamp::Sub2x2).unwrap();
        let mut jpg = data.to_vec();
        if i == 1 {
            jpg.splice(2..2, include!("../../tests/sample-exif.rs"));
        }
        if i == 2 {
            let app1=b"\xff\xe1\x00\x22Exif\0\0II\x2a\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0";
            jpg.splice(2..2, app1.iter().copied());
        }
        for n in (i + 1..=27).step_by(3) {
            fs::write(dir.join(format!("DSC{n:05}.JPG")), &jpg).unwrap();
            fs::write(dir.join(format!("DSC{n:05}.ARW")), b"pair fixture").unwrap();
        }
    }
}
