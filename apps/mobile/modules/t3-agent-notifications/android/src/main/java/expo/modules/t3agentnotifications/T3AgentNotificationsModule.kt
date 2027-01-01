package expo.modules.t3agentnotifications

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class T3AgentNotificationsModule : Module() {
  private var networkManager: ConnectivityManager? = null
  private var path: Pair<Network, List<String>>? = null
  private val networkCallback = object : ConnectivityManager.NetworkCallback() {
    override fun onAvailable(network: Network) {
      val previous = path
      if (previous?.first == network) return
      path = network to emptyList()
      if (previous != null) changed()
    }

    override fun onLinkPropertiesChanged(network: Network, properties: LinkProperties) {
      val current = path ?: return
      if (network != current.first) return
      val links = (properties.linkAddresses.map { it.toString() } +
        properties.routes.map { it.toString() } +
        properties.dnsServers.mapNotNull { it.hostAddress }).sorted()
      if (current.second == links) return
      path = network to links
      if (current.second.isNotEmpty()) changed()
    }

    private fun changed() {
      // Only signal a transition. No network identifier or address leaves Android.
      sendEvent("onDefaultNetworkChanged", emptyMap<String, String>())
    }
  }

  override fun definition() = ModuleDefinition {
    Name("T3AgentNotifications")

    Events("onCompanionChange", "onCompanionProbe", "onDefaultNetworkChanged")
    OnCreate {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        val manager = appContext.reactContext?.getSystemService(ConnectivityManager::class.java)
        if (manager != null) {
          runCatching { manager.registerDefaultNetworkCallback(networkCallback) }
            .onSuccess { networkManager = manager }
        }
      }
      CompanionService.onChange = { sendEvent("onCompanionChange", mapOf("running" to it)) }
      CompanionService.onProbe = { sendEvent("onCompanionProbe", emptyMap<String, String>()) }
    }
    OnDestroy {
      runCatching { networkManager?.unregisterNetworkCallback(networkCallback) }
      networkManager = null
      CompanionService.onChange = null
      CompanionService.onProbe = null
      appContext.reactContext?.let { CompanionService.stop(it) }
    }
    Function("isCompanionRunning") { CompanionService.running }
    Function("startCompanionService") { data: Map<String, String> ->
      CompanionService.start(requireNotNull(appContext.reactContext), data)
    }
    Function("stopCompanionService") {
      appContext.reactContext?.let { CompanionService.stop(it) }
    }
    Function("updateLocalActivity") { data: Map<String, String> ->
      appContext.reactContext?.let { CompanionService.update(it, data) }
    }
    Function("postLocalAlert") { scheme: String, data: Map<String, String> ->
      appContext.reactContext?.let { AgentNotifications.postLocalAlert(it, scheme, data) }
    }

    Function("configure") {
        deviceId: String,
        userId: String,
        scheme: String,
        ongoingEnabled: Boolean
      ->
      appContext.reactContext?.let {
        AgentNotifications.configure(it, deviceId, userId, scheme, ongoingEnabled)
      }
    }

    Function("clear") {
      appContext.reactContext?.let { AgentNotifications.clear(it) }
    }

    Function("showShowcaseActivity") { scheme: String, data: Map<String, String> ->
      appContext.reactContext?.let { AgentNotifications.showcase(it, scheme, data) }
    }

    Function("setThreadOnScreen") { path: String? ->
      AgentNotifications.setThreadOnScreen(path)
    }

    Function("openLiveUpdateSettings") {
      val context = appContext.reactContext
      if (context == null || Build.VERSION.SDK_INT < 36) {
        false
      } else {
        try {
          context.startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_PROMOTION_SETTINGS)
              .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          )
          true
        } catch (_: ActivityNotFoundException) {
          false
        }
      }
    }
  }
}
