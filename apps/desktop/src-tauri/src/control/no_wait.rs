//! The headers of a video, with the promise that no picture is shown out of order. The encoder
//! keeps to it without saying so, and a player that is not told holds back eight pictures.

struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}
impl Reader<'_> {
    fn bit(&mut self) -> Option<bool> {
        let byte = *self.bytes.get(self.at / 8)?;
        let bit = byte >> (7 - self.at % 8) & 1 == 1;
        self.at += 1;
        Some(bit)
    }
    fn skip(&mut self, count: usize) -> Option<()> {
        self.at += count;
        (self.at <= self.bytes.len() * 8).then_some(())
    }
    fn number(&mut self) -> Option<u32> {
        let mut zeros = 0;
        while !self.bit()? {
            zeros += 1;
            if zeros > 31 {
                return None;
            }
        }
        let mut value = 0u32;
        for _ in 0..zeros {
            value = value << 1 | u32::from(self.bit()?);
        }
        Some((1 << zeros) - 1 + value)
    }
}

#[derive(Default)]
struct Writer {
    bytes: Vec<u8>,
    free: u8,
}
impl Writer {
    fn bit(&mut self, on: bool) {
        if self.free == 0 {
            self.bytes.push(0);
            self.free = 8;
        }
        self.free -= 1;
        if let Some(last) = self.bytes.last_mut() {
            *last |= u8::from(on) << self.free;
        }
    }
    fn number(&mut self, value: u32) {
        let value = value + 1;
        let size = 32 - value.leading_zeros();
        for _ in 1..size {
            self.bit(false);
        }
        for at in (0..size).rev() {
            self.bit(value >> at & 1 == 1);
        }
    }
}

/// Nothing when it is of a kind this does not know. It works as it is then, only later.
pub fn told(header: &[u8]) -> Option<Vec<u8>> {
    let (kind, rest) = header.split_first()?;
    // A byte the format puts between zeros, so they cannot be taken for a mark.
    let mut plain = Vec::with_capacity(rest.len());
    for &byte in rest {
        if byte != 3 || !plain.ends_with(&[0, 0]) {
            plain.push(byte);
        }
    }
    // Only the baseline profile, which has no more fields before the size.
    if plain.first() != Some(&66) {
        return None;
    }
    let mut from = Reader {
        bytes: &plain,
        at: 24,
    };
    from.number()?;
    from.number()?;
    match from.number()? {
        0 => {
            from.number()?;
        }
        2 => {}
        _ => return None,
    }
    let kept = from.number()?;
    from.skip(1)?;
    from.number()?;
    from.number()?;
    if !from.bit()? {
        from.skip(1)?;
    }
    from.skip(1)?;
    if from.bit()? {
        for _ in 0..4 {
            from.number()?;
        }
    }
    let until = from.at;
    let described = from.bit()?;
    let mut end = until;
    if described {
        if from.bit()? {
            let mut shape = 0;
            for _ in 0..8 {
                shape = shape << 1 | u32::from(from.bit()?);
            }
            if shape == 255 {
                from.skip(32)?;
            }
        }
        if from.bit()? {
            from.skip(1)?;
        }
        if from.bit()? {
            from.skip(4)?;
            if from.bit()? {
                from.skip(24)?;
            }
        }
        if from.bit()? {
            from.number()?;
            from.number()?;
        }
        if from.bit()? {
            from.skip(65)?;
        }
        if from.bit()? || from.bit()? {
            return None;
        }
        from.skip(1)?;
        end = from.at;
    }

    let mut to = Writer::default();
    let mut copy = Reader {
        bytes: &plain,
        at: 0,
    };
    while copy.at < end {
        let at = copy.at;
        let bit = copy.bit()?;
        to.bit(bit || (described && at == until));
    }
    if !described {
        to.bit(true);
        // Shape, overscan, colors, their place, timing, two buffers and the kind of picture.
        for _ in 0..8 {
            to.bit(false);
        }
    }
    to.bit(true);
    to.bit(true);
    for value in [0, 0, 16, 16, 0, kept] {
        to.number(value);
    }
    to.bit(true);

    let mut out = vec![*kind];
    for byte in to.bytes {
        if byte <= 3 && out[1..].ends_with(&[0, 0]) {
            out.push(3);
        }
        out.push(byte);
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::{told, Reader};

    #[test]
    fn the_promise_is_added_and_the_rest_stays() {
        let given = [0x27, 0x42, 0xc0, 0x16, 0xab, 0x40, 0x50, 0x19, 0xc8];
        let made = told(&given).unwrap();
        assert_eq!(made[..8], given[..8]);
        assert!(made.len() > given.len());
        // A header that has the description already is read to its end and closed the same way.
        assert_eq!(told(&made).unwrap(), made);
        assert!(told(&[0x27, 0x64, 0, 0x28, 0xac]).is_none());
        assert!(told(&given[..5]).is_none());
        let mut number = Reader {
            bytes: &[0b0010_1000],
            at: 0,
        };
        assert_eq!(number.number(), Some(4));
    }
}
