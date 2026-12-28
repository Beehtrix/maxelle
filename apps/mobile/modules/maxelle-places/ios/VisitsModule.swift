import ExpoModulesCore
import Foundation

public class MaxelleVisitsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("MaxelleVisits")

    AsyncFunction("start") { () -> String in
      try VisitMonitor.shared.start()
    }.runOnQueue(.main)

    AsyncFunction("resume") { VisitMonitor.shared.resume() }.runOnQueue(.main)

    AsyncFunction("stop") { try VisitMonitor.shared.stop() }.runOnQueue(.main)

    AsyncFunction("status") { () -> [String: Any] in
      VisitMonitor.shared.status()
    }.runOnQueue(.main)

    AsyncFunction("requestAlways") { (promise: Promise) in
      VisitMonitor.shared.requestAlways { promise.resolve() }
    }.runOnQueue(.main)

    AsyncFunction("read") { (secret: String) -> [String: Any] in
      let (visits, count) = try VisitMonitor.shared.inbox.open(with: secret)
      return [
        "visits": visits.compactMap { try? JSONSerialization.jsonObject(with: $0) },
        "count": count,
      ]
    }.runOnQueue(.main)

    AsyncFunction("consume") { (count: Double) in
      try VisitMonitor.shared.inbox.consume(Int(min(count, Double(VisitInbox.lines))))
    }.runOnQueue(.main)
  }
}
