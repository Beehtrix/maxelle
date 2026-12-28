import ExpoModulesCore
import UIKit

public class VisitsAppDelegate: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    VisitMonitor.shared.resume()
    return true
  }
}
