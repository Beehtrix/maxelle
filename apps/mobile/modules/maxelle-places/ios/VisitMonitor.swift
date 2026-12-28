import CoreLocation
import UIKit

/// The visit monitoring of iOS, which also starts the app again after it was ended. Nothing here
/// writes to a log. Everything runs on the main thread.
final class VisitMonitor: NSObject, CLLocationManagerDelegate {
  static let shared = VisitMonitor()

  let inbox = VisitInbox(
    folder: FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("maxelle-visits", isDirectory: true))
  private var manager: CLLocationManager?
  private var asked: [() -> Void] = []
  private var watching: NSObjectProtocol?

  private static var today: Int { Int(Date().timeIntervalSince1970 / 86_400) }

  private func location() -> CLLocationManager {
    if let manager { return manager }
    let next = CLLocationManager()
    next.delegate = self
    manager = next
    return next
  }

  /// Recreates the manager at launch, so a visit that started the app is delivered.
  func resume() {
    guard inbox.on else { return }
    try? inbox.prune(today: Self.today)
    let manager = location()
    if manager.authorizationStatus != .notDetermined { manager.startMonitoringVisits() }
  }

  func start() throws -> String {
    let secret = try inbox.start()
    resume()
    return secret
  }

  func stop() throws {
    location().stopMonitoringVisits()
    try inbox.stop()
  }

  func status() -> [String: Any] {
    let manager = location()
    let access: String
    switch manager.authorizationStatus {
    case .authorizedAlways: access = "always"
    case .authorizedWhenInUse: access = "whenInUse"
    case .notDetermined: access = "notDetermined"
    default: access = "denied"
    }
    return ["access": access, "precise": manager.accuracyAuthorization == .fullAccuracy]
  }

  /// Ends when the person has answered, or at once when iOS shows no question.
  func requestAlways(_ done: @escaping () -> Void) {
    asked.append(done)
    if watching == nil {
      watching = NotificationCenter.default.addObserver(
        forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
      ) { [weak self] _ in self?.answered() }
    }
    location().requestAlwaysAuthorization()
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
      // A question on the screen makes the app inactive.
      if UIApplication.shared.applicationState == .active { self?.answered() }
    }
  }

  private func answered() {
    if let watching { NotificationCenter.default.removeObserver(watching) }
    watching = nil
    let waiting = asked
    asked = []
    for done in waiting { done() }
  }

  func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    if manager.authorizationStatus == .notDetermined { return }
    resume()
    answered()
  }

  func locationManager(_ manager: CLLocationManager, didVisit visit: CLVisit) {
    guard inbox.on else { return manager.stopMonitoringVisits() }
    guard visit.horizontalAccuracy >= 0, CLLocationCoordinate2DIsValid(visit.coordinate) else {
      return
    }
    let arrival = visit.arrivalDate == .distantPast ? nil : visit.arrivalDate
    let departure = visit.departureDate == .distantFuture ? nil : visit.departureDate
    let body: [String: Any] = [
      "arrival": arrival.map { Int64($0.timeIntervalSince1970 * 1000) } ?? NSNull(),
      "departure": departure.map { Int64($0.timeIntervalSince1970 * 1000) } ?? NSNull(),
      "latitude": visit.coordinate.latitude,
      "longitude": visit.coordinate.longitude,
      "accuracy": visit.horizontalAccuracy,
      "offset": TimeZone.current.secondsFromGMT(for: arrival ?? departure ?? Date()) / 60,
    ]
    guard let data = try? JSONSerialization.data(withJSONObject: body) else { return }
    try? inbox.append(data, today: Self.today)
  }
}
