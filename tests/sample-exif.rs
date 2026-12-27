{
    use exif::{Field, In, Tag, Value, experimental::Writer};
    let ascii = |s: &str| Value::Ascii(vec![s.as_bytes().to_vec()]);
    let rational = |a: u32, b: u32| Value::Rational(vec![(a, b).into()]);
    let fields = [
        (Tag::Make, ascii("Example")),
        (Tag::Model, ascii("Example Camera")),
        (Tag::LensModel, ascii("24-70mm F2.8")),
        (Tag::PhotographicSensitivity, Value::Short(vec![800])),
        (Tag::FocalLength, rational(50, 1)),
        (Tag::FocalLengthIn35mmFilm, Value::Short(vec![75])),
        (Tag::FNumber, rational(28, 10)),
        (Tag::ExposureTime, rational(1, 500)),
        (Tag::ExposureBiasValue, Value::SRational(vec![(-1, 3).into()])),
        (Tag::DateTimeOriginal, ascii("2026:05:12 14:32:09")),
    ].map(|(tag, value)| Field { tag, ifd_num: In::PRIMARY, value });
    let mut writer = Writer::new();
    for field in &fields { writer.push_field(field); }
    let mut tiff = std::io::Cursor::new(Vec::new());
    writer.write(&mut tiff, true).unwrap();
    let mut segment = vec![0xff, 0xe1];
    segment.extend_from_slice(&((tiff.get_ref().len()+8) as u16).to_be_bytes());
    segment.extend_from_slice(b"Exif\0\0");
    segment.extend_from_slice(tiff.get_ref());
    segment
}
