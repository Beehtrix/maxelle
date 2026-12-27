//! The main screen as H.264, for the person's own phone. The system hands over a picture only when
//! something changed, and nothing is encoded faster than the phone takes it, so the picture there
//! stays close to now.
use super::{base64, no_wait};
use block2::RcBlock;
use core_foundation::array::CFArray;
use core_foundation::base::{CFType, CFTypeRef, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
use core_foundation::number::CFNumber;
use core_foundation::string::{CFString, CFStringRef};
use dispatch2::{DispatchQueue, DispatchRetained};
use objc2::encode::{Encode, Encoding};
use objc2::rc::{Allocated, Retained};
use objc2::runtime::{AnyClass, AnyObject, Bool, NSObject, NSObjectProtocol};
use objc2::{class, define_class, msg_send, sel, AllocAnyThread, DefinedClass};
use objc2_foundation::{NSArray, NSError};
use serde_json::{json, Value};
use std::ffi::c_void;
use std::ptr::null;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::SeqCst};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

/// Pictures a second while something moves.
const RATE: i32 = 15;
/// Encoded and not yet confirmed by the phone. More of them would only be older.
const AHEAD: u64 = 6;
const BITS: i32 = 1_400_000;
/// In one second, so a full picture stays small enough for the way it takes.
const MOST_BYTES: i32 = 260_000;
/// A picture that stands still is sent again this often to become sharp.
const SHARPEN: Duration = Duration::from_millis(250);
const SHARPER: u8 = 3;
const START: Duration = Duration::from_secs(8);

const H264: u32 = u32::from_be_bytes(*b"avc1");
/// Planar, the way encoders take it.
const PIXELS: u32 = u32::from_be_bytes(*b"420v");

#[repr(C)]
#[derive(Clone, Copy)]
struct CMTime {
    value: i64,
    timescale: i32,
    flags: u32,
    epoch: i64,
}
unsafe impl Encode for CMTime {
    const ENCODING: Encoding = Encoding::Struct(
        "?",
        &[i64::ENCODING, i32::ENCODING, u32::ENCODING, i64::ENCODING],
    );
}
impl CMTime {
    fn new(value: i64, timescale: i32) -> Self {
        Self {
            value,
            timescale,
            flags: 1,
            epoch: 0,
        }
    }
}

type Session = CFTypeRef;
type OnEncoded = extern "C" fn(*mut c_void, *mut c_void, i32, u32, CFTypeRef);

#[link(name = "ScreenCaptureKit", kind = "framework")]
extern "C" {}
#[link(name = "CoreVideo", kind = "framework")]
extern "C" {}
#[link(name = "CoreMedia", kind = "framework")]
extern "C" {
    static kCMSampleAttachmentKey_NotSync: CFStringRef;
    fn CMSampleBufferGetImageBuffer(sample: CFTypeRef) -> CFTypeRef;
    fn CMSampleBufferGetDataBuffer(sample: CFTypeRef) -> CFTypeRef;
    fn CMSampleBufferGetFormatDescription(sample: CFTypeRef) -> CFTypeRef;
    fn CMSampleBufferGetSampleAttachmentsArray(sample: CFTypeRef, make: u8) -> CFTypeRef;
    fn CMBlockBufferGetDataLength(block: CFTypeRef) -> usize;
    fn CMBlockBufferCopyDataBytes(block: CFTypeRef, from: usize, size: usize, to: *mut u8) -> i32;
    fn CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
        format: CFTypeRef,
        index: usize,
        set: *mut *const u8,
        size: *mut usize,
        count: *mut usize,
        length_bytes: *mut i32,
    ) -> i32;
}
#[link(name = "VideoToolbox", kind = "framework")]
extern "C" {
    static kVTCompressionPropertyKey_RealTime: CFStringRef;
    static kVTCompressionPropertyKey_AllowFrameReordering: CFStringRef;
    static kVTCompressionPropertyKey_ProfileLevel: CFStringRef;
    static kVTProfileLevel_H264_ConstrainedBaseline_AutoLevel: CFStringRef;
    static kVTCompressionPropertyKey_AverageBitRate: CFStringRef;
    static kVTCompressionPropertyKey_DataRateLimits: CFStringRef;
    static kVTCompressionPropertyKey_ExpectedFrameRate: CFStringRef;
    static kVTCompressionPropertyKey_MaxKeyFrameInterval: CFStringRef;
    static kVTEncodeFrameOptionKey_ForceKeyFrame: CFStringRef;
    fn VTCompressionSessionCreate(
        allocator: *const c_void,
        width: i32,
        height: i32,
        codec: u32,
        specification: *const c_void,
        source: *const c_void,
        data_allocator: *const c_void,
        callback: OnEncoded,
        context: *mut c_void,
        session: *mut Session,
    ) -> i32;
    fn VTSessionSetProperty(session: Session, key: CFStringRef, value: CFTypeRef) -> i32;
    fn VTCompressionSessionEncodeFrame(
        session: Session,
        picture: CFTypeRef,
        at: CMTime,
        duration: CMTime,
        options: CFDictionaryRef,
        frame: *mut c_void,
        flags: *mut u32,
    ) -> i32;
    fn VTCompressionSessionCompleteFrames(session: Session, until: CMTime) -> i32;
    fn VTCompressionSessionInvalidate(session: Session);
}
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGMainDisplayID() -> u32;
}

/// One encoded picture, in the form that carries its own headers.
struct Packet {
    key: bool,
    data: Vec<u8>,
}
type Give = Box<dyn Fn(Packet) + Send + Sync>;

struct Output {
    give: Give,
    /// Handed to the encoder and not back yet.
    inside: AtomicU64,
}
struct Encoder {
    session: CFType,
    output: Box<Output>,
    began: Instant,
}
// The session may be used from any thread. Calls are made under a lock.
unsafe impl Send for Encoder {}

extern "C" fn encoded(
    context: *mut c_void,
    _frame: *mut c_void,
    status: i32,
    _flags: u32,
    sample: CFTypeRef,
) {
    let output = unsafe { &*(context as *const Output) };
    if status == 0 && !sample.is_null() {
        if let Some(packet) = unsafe { packet(sample) } {
            (output.give)(packet);
        }
    }
    output.inside.fetch_sub(1, SeqCst);
}

unsafe fn packet(sample: CFTypeRef) -> Option<Packet> {
    let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, 0);
    let key = attachments.is_null() || {
        let list: CFArray<CFType> = CFArray::wrap_under_get_rule(attachments.cast());
        let first: Option<CFDictionary<CFString, CFType>> = list
            .get(0)
            .map(|entry| CFDictionary::wrap_under_get_rule(entry.as_CFTypeRef().cast()));
        let not_sync = CFString::wrap_under_get_rule(kCMSampleAttachmentKey_NotSync);
        first.is_none_or(|entry| {
            entry
                .find(&not_sync)
                .is_none_or(|value| *value != CFBoolean::true_value().as_CFType())
        })
    };
    let mark = [0u8, 0, 0, 1];
    let mut data = Vec::new();
    if key {
        let format = CMSampleBufferGetFormatDescription(sample);
        for index in 0..2 {
            let (mut set, mut size) = (null(), 0usize);
            if CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
                format,
                index,
                &mut set,
                &mut size,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            ) != 0
            {
                return None;
            }
            data.extend(mark);
            let set = std::slice::from_raw_parts(set, size);
            match (index == 0).then(|| no_wait::told(set)).flatten() {
                Some(told) => data.extend(told),
                None => data.extend(set),
            }
        }
    }
    let block = CMSampleBufferGetDataBuffer(sample);
    if block.is_null() {
        return None;
    }
    let mut body = vec![0u8; CMBlockBufferGetDataLength(block)];
    if CMBlockBufferCopyDataBytes(block, 0, body.len(), body.as_mut_ptr()) != 0 {
        return None;
    }
    // Every part begins with its length in four bytes.
    let mut rest = &body[..];
    while rest.len() > 4 {
        let (length, after) = rest.split_at(4);
        let length = u32::from_be_bytes(length.try_into().ok()?) as usize;
        data.extend(mark);
        data.extend(after.get(..length)?);
        rest = &after[length..];
    }
    Some(Packet { key, data })
}

impl Encoder {
    fn new(width: i32, height: i32, give: Give) -> Result<Self, String> {
        let output = Box::new(Output {
            give,
            inside: AtomicU64::new(0),
        });
        let mut session: Session = null();
        let made = unsafe {
            VTCompressionSessionCreate(
                null(),
                width,
                height,
                H264,
                null(),
                null(),
                null(),
                encoded,
                (&*output as *const Output).cast_mut().cast(),
                &mut session,
            )
        };
        if made != 0 || session.is_null() {
            return Err("video:none".into());
        }
        let session = unsafe { CFType::wrap_under_create_rule(session) };
        let number = |value: i32| CFNumber::from(value).as_CFType();
        unsafe {
            for (key, value) in [
                (
                    kVTCompressionPropertyKey_RealTime,
                    CFBoolean::true_value().as_CFType(),
                ),
                (
                    kVTCompressionPropertyKey_AllowFrameReordering,
                    CFBoolean::false_value().as_CFType(),
                ),
                (
                    kVTCompressionPropertyKey_ProfileLevel,
                    CFString::wrap_under_get_rule(
                        kVTProfileLevel_H264_ConstrainedBaseline_AutoLevel,
                    )
                    .as_CFType(),
                ),
                (kVTCompressionPropertyKey_AverageBitRate, number(BITS)),
                (
                    kVTCompressionPropertyKey_DataRateLimits,
                    CFArray::from_CFTypes(&[number(MOST_BYTES), number(1)]).as_CFType(),
                ),
                (kVTCompressionPropertyKey_ExpectedFrameRate, number(RATE)),
                // One comes when the phone needs it.
                (kVTCompressionPropertyKey_MaxKeyFrameInterval, number(6000)),
            ] {
                VTSessionSetProperty(session.as_CFTypeRef(), key, value.as_CFTypeRef());
            }
        }
        Ok(Self {
            session,
            output,
            began: Instant::now(),
        })
    }

    fn encode(&self, picture: &CFType, key: bool) {
        self.output.inside.fetch_add(1, SeqCst);
        let options = key.then(|| unsafe {
            CFDictionary::from_CFType_pairs(&[(
                CFString::wrap_under_get_rule(kVTEncodeFrameOptionKey_ForceKeyFrame),
                CFBoolean::true_value(),
            )])
        });
        let at = CMTime::new(self.began.elapsed().as_micros() as i64, 1_000_000);
        let taken = unsafe {
            VTCompressionSessionEncodeFrame(
                self.session.as_CFTypeRef(),
                picture.as_CFTypeRef(),
                at,
                CMTime {
                    flags: 0,
                    ..CMTime::new(0, 0)
                },
                options
                    .as_ref()
                    .map_or(null(), |options| options.as_concrete_TypeRef()),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if taken != 0 {
            self.output.inside.fetch_sub(1, SeqCst);
        }
    }

    fn finish(&self) {
        unsafe {
            VTCompressionSessionCompleteFrames(
                self.session.as_CFTypeRef(),
                CMTime {
                    flags: 0,
                    ..CMTime::new(0, 0)
                },
            )
        };
    }
}
impl Drop for Encoder {
    fn drop(&mut self) {
        // After this no callback comes, so what it points to may go.
        self.finish();
        unsafe { VTCompressionSessionInvalidate(self.session.as_CFTypeRef()) };
    }
}

struct Latest {
    picture: Option<CFType>,
    /// It has not been encoded yet.
    fresh: bool,
    /// How many times more it is sent to become sharp.
    sharpen: u8,
    encoded: Instant,
}
// Only ever touched under the lock.
unsafe impl Send for Latest {}

struct Shared {
    encoder: Mutex<Option<Encoder>>,
    latest: Mutex<Latest>,
    /// Numbers of the last picture sent and the last one the phone confirmed.
    sent: Arc<AtomicU64>,
    seen: AtomicU64,
    wants_key: AtomicBool,
    broken: AtomicBool,
}
impl Shared {
    fn new(width: i32, height: i32, say: fn(Value)) -> Result<Arc<Self>, String> {
        let sent = Arc::new(AtomicU64::new(0));
        let count = sent.clone();
        let encoder = Encoder::new(
            width,
            height,
            Box::new(move |packet| {
                let n = count.fetch_add(1, SeqCst) + 1;
                say(json!({
                    "event": "video", "n": n, "key": packet.key,
                    "width": width, "height": height, "data": base64(&packet.data),
                }));
            }),
        )?;
        Ok(Arc::new(Self {
            encoder: Mutex::new(Some(encoder)),
            latest: Mutex::new(Latest {
                picture: None,
                fresh: false,
                sharpen: 0,
                encoded: Instant::now(),
            }),
            sent,
            seen: AtomicU64::new(0),
            wants_key: AtomicBool::new(true),
            broken: AtomicBool::new(false),
        }))
    }

    fn arrived(&self, picture: CFType) {
        {
            let mut latest = self.latest.lock().unwrap_or_else(|e| e.into_inner());
            latest.picture = Some(picture);
            latest.fresh = true;
            latest.sharpen = SHARPER;
        }
        self.pump();
    }

    /// Encodes the newest picture when the phone has room for it.
    fn pump(&self) {
        let encoder = self.encoder.lock().unwrap_or_else(|e| e.into_inner());
        let Some(encoder) = encoder.as_ref() else {
            return;
        };
        let mut latest = self.latest.lock().unwrap_or_else(|e| e.into_inner());
        let ahead = encoder.output.inside.load(SeqCst)
            + self
                .sent
                .load(SeqCst)
                .saturating_sub(self.seen.load(SeqCst));
        let key = self.wants_key.load(SeqCst);
        let again = latest.sharpen > 0 && latest.encoded.elapsed() >= SHARPEN;
        if ahead >= AHEAD || !(latest.fresh || again || key) {
            return;
        }
        let Some(picture) = latest.picture.clone() else {
            return;
        };
        if !latest.fresh && !key {
            latest.sharpen -= 1;
        }
        latest.fresh = false;
        latest.encoded = Instant::now();
        self.wants_key.store(false, SeqCst);
        drop(latest);
        encoder.encode(&picture, key);
    }
}

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "MaxelleScreenOutput"]
    #[ivars = Arc<Shared>]
    struct Receiver;

    unsafe impl NSObjectProtocol for Receiver {}

    impl Receiver {
        #[unsafe(method(stream:didOutputSampleBuffer:ofType:))]
        fn output(&self, _stream: *mut AnyObject, sample: *const c_void, _kind: isize) {
            // Nothing is in it while the screen stands still.
            let picture = unsafe { CMSampleBufferGetImageBuffer(sample) };
            if !picture.is_null() {
                self.ivars()
                    .arrived(unsafe { CFType::wrap_under_get_rule(picture) });
            }
        }

        #[unsafe(method(stream:didStopWithError:))]
        fn stopped(&self, _stream: *mut AnyObject, _error: *mut NSError) {
            self.ivars().broken.store(true, SeqCst);
        }
    }
);

pub struct Video {
    shared: Arc<Shared>,
    stream: Retained<AnyObject>,
    _receiver: Retained<Receiver>,
    _queue: DispatchRetained<DispatchQueue>,
}

/// Moves what a system block was given to the thread that waits for it.
struct Passed(Option<Retained<AnyObject>>);
unsafe impl Send for Passed {}

/// The main screen, waiting for the answer of the system.
fn main_display() -> Result<Retained<AnyObject>, String> {
    let (sender, answer) = mpsc::channel();
    let done = RcBlock::new(move |content: *mut AnyObject, _error: *mut NSError| {
        let _ = sender.send(Passed(unsafe { Retained::retain(content) }));
    });
    let missing = || "video:none".to_string();
    unsafe {
        let _: () = msg_send![
            class!(SCShareableContent),
            getShareableContentExcludingDesktopWindows: Bool::NO,
            onScreenWindowsOnly: Bool::YES,
            completionHandler: &*done
        ];
        let content = answer
            .recv_timeout(START)
            .ok()
            .and_then(|passed| passed.0)
            .ok_or_else(missing)?;
        let displays: Retained<NSArray<AnyObject>> = msg_send![&*content, displays];
        let main = CGMainDisplayID();
        displays
            .iter()
            .find(|display| {
                let id: u32 = msg_send![&**display, displayID];
                id == main
            })
            .ok_or_else(missing)
    }
}

impl Video {
    pub fn available() -> bool {
        AnyClass::get(c"SCStream").is_some()
    }

    pub fn start(width: f64, say: fn(Value)) -> Result<Self, String> {
        let display = main_display()?;
        let filter: Retained<AnyObject> = unsafe {
            let fresh: Allocated<AnyObject> = msg_send![class!(SCContentFilter), alloc];
            msg_send![fresh, initWithDisplay: &*display, excludingWindows: &*NSArray::<AnyObject>::new()]
        };
        Self::of(&display, &filter, width, say)
    }

    fn of(
        display: &AnyObject,
        filter: &AnyObject,
        width: f64,
        say: fn(Value),
    ) -> Result<Self, String> {
        unsafe {
            let (own_width, own_height): (isize, isize) =
                (msg_send![display, width], msg_send![display, height]);
            // Encoders take even sizes only.
            let even = |size: f64| ((size / 2.0).round() as i32).max(1) * 2;
            let wide = even(width.clamp(480.0, 1920.0));
            let high = even(f64::from(wide) * own_height as f64 / (own_width as f64).max(1.0));
            let shared = Shared::new(wide, high, say)?;

            let settings: Retained<AnyObject> = msg_send![class!(SCStreamConfiguration), new];
            let _: () = msg_send![&*settings, setWidth: wide as usize];
            let _: () = msg_send![&*settings, setHeight: high as usize];
            let _: () = msg_send![&*settings, setMinimumFrameInterval: CMTime::new(1, RATE)];
            let _: () = msg_send![&*settings, setPixelFormat: PIXELS];
            let _: () = msg_send![&*settings, setShowsCursor: Bool::YES];
            let _: () = msg_send![&*settings, setQueueDepth: 5isize];

            let receiver = Receiver::alloc().set_ivars(shared.clone());
            let receiver: Retained<Receiver> = msg_send![super(receiver), init];
            let fresh: Allocated<AnyObject> = msg_send![class!(SCStream), alloc];
            let stream: Retained<AnyObject> = msg_send![
                fresh, initWithFilter: filter, configuration: &*settings, delegate: &*receiver
            ];
            let queue = DispatchQueue::new("ai.maxelle.screen", None);
            let problem = || "video:none".to_string();
            let mut error: *mut NSError = std::ptr::null_mut();
            let added: Bool = msg_send![
                &*stream, addStreamOutput: &*receiver, type: 0isize,
                sampleHandlerQueue: &*queue, error: &mut error
            ];
            if !added.as_bool() {
                return Err(problem());
            }
            let (sender, answer) = mpsc::channel();
            let done = RcBlock::new(move |error: *mut NSError| {
                let _ = sender.send(error.is_null());
            });
            let _: () = msg_send![&*stream, startCaptureWithCompletionHandler: &*done];
            if answer.recv_timeout(START) != Ok(true) {
                return Err(problem());
            }
            Ok(Self {
                shared,
                stream,
                _receiver: receiver,
                _queue: queue,
            })
        }
    }

    /// False once the system ended it.
    pub fn tick(&self) -> bool {
        self.shared.pump();
        !self.shared.broken.load(SeqCst)
    }
    pub fn seen(&self, n: u64) {
        let sent = self.shared.sent.load(SeqCst);
        self.shared.seen.fetch_max(n.min(sent), SeqCst);
        self.shared.pump();
    }
    /// The phone lost something, so it needs a picture that stands on its own.
    pub fn renew(&self) {
        let sent = self.shared.sent.load(SeqCst);
        self.shared.seen.store(sent, SeqCst);
        self.shared.wants_key.store(true, SeqCst);
        self.shared.pump();
    }
}
impl Drop for Video {
    fn drop(&mut self) {
        let (sender, answer) = mpsc::channel();
        let done = RcBlock::new(move |_error: *mut NSError| {
            let _ = sender.send(());
        });
        unsafe {
            let responds: Bool = msg_send![&*self.stream, respondsToSelector: sel!(stopCaptureWithCompletionHandler:)];
            if responds.as_bool() {
                let _: () = msg_send![&*self.stream, stopCaptureWithCompletionHandler: &*done];
                let _ = answer.recv_timeout(Duration::from_secs(2));
            }
        }
        self.shared
            .encoder
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    extern "C" {
        fn CVPixelBufferCreate(
            allocator: *const c_void,
            width: usize,
            height: usize,
            format: u32,
            attributes: *const c_void,
            buffer: *mut CFTypeRef,
        ) -> i32;
        fn CVPixelBufferLockBaseAddress(buffer: CFTypeRef, flags: u64) -> i32;
        fn CVPixelBufferUnlockBaseAddress(buffer: CFTypeRef, flags: u64) -> i32;
        fn CVPixelBufferGetBaseAddressOfPlane(buffer: CFTypeRef, plane: usize) -> *mut u8;
        fn CVPixelBufferGetBytesPerRowOfPlane(buffer: CFTypeRef, plane: usize) -> usize;
    }
    const WIDTH: usize = 640;
    const HEIGHT: usize = 400;

    /// A bright square on a dark ground, `step` places along.
    fn drawn(step: usize) -> CFType {
        unsafe {
            let mut buffer = null();
            assert_eq!(
                CVPixelBufferCreate(null(), WIDTH, HEIGHT, PIXELS, null(), &mut buffer),
                0
            );
            CVPixelBufferLockBaseAddress(buffer, 0);
            for (plane, rows) in [(0, HEIGHT), (1, HEIGHT / 2)] {
                let start = CVPixelBufferGetBaseAddressOfPlane(buffer, plane);
                let stride = CVPixelBufferGetBytesPerRowOfPlane(buffer, plane);
                for y in 0..rows {
                    for x in 0..WIDTH {
                        let inside =
                            (100..200).contains(&y) && (step * 20..step * 20 + 100).contains(&x);
                        *start.add(y * stride + x) = match (plane, inside) {
                            (1, _) => 128,
                            (_, true) => 220,
                            _ => 30,
                        };
                    }
                }
            }
            CVPixelBufferUnlockBaseAddress(buffer, 0);
            CFType::wrap_under_create_rule(buffer)
        }
    }
    /// The kinds of the parts, by their marks.
    fn parts(data: &[u8]) -> Vec<u8> {
        data.windows(5)
            .filter(|part| part[..4] == [0, 0, 0, 1])
            .map(|part| part[4] & 31)
            .collect()
    }

    #[test]
    fn the_first_picture_stands_on_its_own_and_the_next_ones_do_not() {
        let packets = Arc::new(Mutex::new(Vec::new()));
        let kept = packets.clone();
        let encoder = Encoder::new(
            WIDTH as i32,
            HEIGHT as i32,
            Box::new(move |packet| kept.lock().unwrap().push(packet)),
        )
        .unwrap();
        for step in 0..12 {
            encoder.encode(&drawn(step), step == 0 || step == 8);
            std::thread::sleep(Duration::from_millis(20));
        }
        encoder.finish();
        assert_eq!(encoder.output.inside.load(SeqCst), 0);
        let packets = packets.lock().unwrap();
        assert_eq!(packets.len(), 12);
        for (at, packet) in packets.iter().enumerate() {
            let kinds = parts(&packet.data);
            assert_eq!(packet.key, at == 0 || at == 8, "{at}");
            assert_eq!(
                packet.key,
                kinds.starts_with(&[7, 8]) && kinds.contains(&5),
                "{kinds:?}"
            );
        }
        // For the check of what a phone makes of it.
        if let Ok(path) = std::env::var("MAXELLE_VIDEO_SAMPLE") {
            let lines: Vec<_> = packets
                .iter()
                .map(|packet| json!({ "key": packet.key, "data": base64(&packet.data) }))
                .collect();
            std::fs::write(path, json!(lines).to_string()).unwrap();
        }
    }

    #[test]
    fn nothing_is_encoded_faster_than_the_phone_takes_it() {
        static SAID: AtomicUsize = AtomicUsize::new(0);
        let shared = Shared::new(WIDTH as i32, HEIGHT as i32, |_| {
            SAID.fetch_add(1, SeqCst);
        })
        .unwrap();
        let settle = || {
            let encoder = shared.encoder.lock().unwrap();
            encoder.as_ref().unwrap().finish();
        };
        for step in 0..20 {
            shared.arrived(drawn(step));
            settle();
        }
        assert_eq!(SAID.load(SeqCst) as u64, AHEAD);
        // Room for one more, and it is the newest picture.
        shared.seen.store(1, SeqCst);
        shared.pump();
        settle();
        assert_eq!(SAID.load(SeqCst) as u64, AHEAD + 1);
        assert!(!shared.latest.lock().unwrap().fresh);
    }

    /// Needs the permission to record the screen. No window is in the picture.
    #[test]
    #[ignore = "needs a screen and the permission to record it"]
    fn the_system_hands_over_the_screen() {
        extern "C" {
            fn CGPreflightScreenCaptureAccess() -> bool;
        }
        static SAID: AtomicUsize = AtomicUsize::new(0);
        assert!(unsafe { CGPreflightScreenCaptureAccess() });
        let display = main_display().unwrap();
        let filter: Retained<AnyObject> = unsafe {
            let fresh: Allocated<AnyObject> = msg_send![class!(SCContentFilter), alloc];
            msg_send![fresh, initWithDisplay: &*display, includingWindows: &*NSArray::<AnyObject>::new()]
        };
        let video = Video::of(&display, &filter, 1280.0, |line| {
            SAID.fetch_add(1, SeqCst);
            if let Ok(path) = std::env::var("MAXELLE_VIDEO_SAMPLE") {
                let _ = std::fs::write(path, json!([line]).to_string());
            }
        })
        .unwrap();
        let wait = || {
            for _ in 0..40 {
                assert!(video.tick());
                std::thread::sleep(Duration::from_millis(40));
            }
        };
        wait();
        let first = SAID.load(SeqCst);
        assert!(first > 0);
        video.renew();
        wait();
        assert!(SAID.load(SeqCst) > first);
    }
}
