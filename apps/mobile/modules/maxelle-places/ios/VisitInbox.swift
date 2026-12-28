import CryptoKit
import Foundation

/// Visits waiting for the app to open them, sealed as packages/sync/envelope.ts writes and opens.
/// They can be written while the phone is locked, and read only with the private key, which the
/// app keeps where it opens only on an unlocked phone.
struct VisitInbox {
  /// Also the name the content is bound to.
  static let name = Data("maxelle/visit".utf8)
  static let lines = 600
  static let days = 56

  let folder: URL
  private var key: URL { folder.appendingPathComponent("key") }
  private var file: URL { folder.appendingPathComponent("inbox") }

  /// True also while the file cannot be read yet.
  var on: Bool { FileManager.default.fileExists(atPath: key.path) }

  /// Gives the private key, which is not kept here.
  func start() throws -> String {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    var folder = self.folder
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try folder.setResourceValues(values)
    let pair = P256.KeyAgreement.PrivateKey()
    try? FileManager.default.removeItem(at: file)
    try write(pair.publicKey.x963Representation, to: key)
    return pair.rawRepresentation.base64EncodedString()
  }

  func stop() throws {
    if FileManager.default.fileExists(atPath: folder.path) {
      try FileManager.default.removeItem(at: folder)
    }
  }

  func append(_ visit: Data, today: Int) throws {
    let open = try P256.KeyAgreement.PublicKey(x963Representation: Data(contentsOf: key))
    let line = "\(today) \(try Self.seal(visit, to: open))"
    var kept = try read().filter { Self.day(of: $0) > today - Self.days }
    kept.append(line)
    try save(Array(kept.suffix(Self.lines)))
  }

  func prune(today: Int) throws {
    let all = try read()
    let kept = all.filter { Self.day(of: $0) > today - Self.days }
    if kept.count != all.count { try save(kept) }
  }

  /// What can be opened, and how many lines were looked at.
  func open(with secret: String) throws -> (visits: [Data], count: Int) {
    guard let raw = Data(base64Encoded: secret) else { return ([], 0) }
    let mine = try P256.KeyAgreement.PrivateKey(rawRepresentation: raw)
    let all = try read()
    let visits = all.compactMap { line in
      line.split(separator: " ").last.flatMap { try? Self.open(String($0), with: mine) }
    }
    return (visits, all.count)
  }

  func consume(_ count: Int) throws {
    let all = try read()
    if count > 0 && !all.isEmpty { try save(Array(all.dropFirst(min(count, all.count)))) }
  }

  private static func day(of line: String) -> Int {
    Int(line.prefix { $0 != " " }) ?? 0
  }

  /// A file that exists and cannot be read throws, so it is never written over.
  private func read() throws -> [String] {
    if !FileManager.default.fileExists(atPath: file.path) { return [] }
    return try String(contentsOf: file, encoding: .utf8).split(separator: "\n").map(String.init)
  }

  private func save(_ lines: [String]) throws {
    try write(Data(lines.map { $0 + "\n" }.joined().utf8), to: file)
  }

  private func write(_ data: Data, to url: URL) throws {
    #if os(iOS)
      try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    #else
      try data.write(to: url, options: .atomic)
    #endif
  }

  private static func derived(_ shared: SharedSecret, point: Data) -> SymmetricKey {
    shared.hkdfDerivedSymmetricKey(
      using: SHA256.self, salt: point, sharedInfo: Data("maxelle/envelope".utf8),
      outputByteCount: 32)
  }

  /// The point of a new pair, the nonce, the ciphertext and the tag, in base64url.
  static func seal(_ body: Data, to open: P256.KeyAgreement.PublicKey) throws -> String {
    let pair = P256.KeyAgreement.PrivateKey()
    let point = pair.publicKey.x963Representation
    let key = derived(try pair.sharedSecretFromKeyAgreement(with: open), point: point)
    let box = try AES.GCM.seal(body, using: key, authenticating: name)
    let sealed = point + Data(box.nonce) + box.ciphertext + box.tag
    return sealed.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  static func open(_ sealed: String, with mine: P256.KeyAgreement.PrivateKey) throws -> Data {
    var text = sealed.replacingOccurrences(of: "-", with: "+")
      .replacingOccurrences(of: "_", with: "/")
    text += String(repeating: "=", count: (4 - text.count % 4) % 4)
    guard let bytes = Data(base64Encoded: text), bytes.count > 65 + 12 + 16 else {
      throw CocoaError(.coderInvalidValue)
    }
    let point = Data(bytes.prefix(65))
    let other = try P256.KeyAgreement.PublicKey(x963Representation: point)
    let key = derived(try mine.sharedSecretFromKeyAgreement(with: other), point: point)
    let box = try AES.GCM.SealedBox(combined: Data(bytes.dropFirst(65)))
    return try AES.GCM.open(box, using: key, authenticating: name)
  }
}
