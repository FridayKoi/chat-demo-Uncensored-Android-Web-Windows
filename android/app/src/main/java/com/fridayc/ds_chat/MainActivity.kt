package com.fridayc.ds_chat

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.res.Configuration
import android.graphics.Color as AndroidColor
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.MediaStore
import android.util.Base64
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.widget.FrameLayout
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.BackEventCompat
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewFeature
import com.fridayc.ds_chat.ui.theme.DSChatTheme
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap

/**
 * Chat-demo 的 WebView 壳。
 *
 * 页面从 assets/public 加载，源固定为 https://appassets.androidplatform.net，
 * 因此 localStorage / IndexedDB / fetch 都处在一个正常的 HTTPS 安全上下文里，
 * 直接访问 api.deepseek.com 也不会被 CORS 拦截。
 */
class MainActivity : ComponentActivity() {

    private var webView: WebView? = null
    /** WebView 的容器：键盘动画时只缩这一层，由 insets 动画逐帧驱动。 */
    private var webContainer: FrameLayout? = null
    /** IME 动画进行中：此时普通 insets 回调给的是终点值，不能直接套用。 */
    private var imeAnimationRunning = false
    /** 已下发给页面的键盘偏移（CSS px），避免重复 evaluateJavascript。 */
    private var lastImeCss = -1f
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    /** 拍照走 ACTION_IMAGE_CAPTURE 时，结果通过这个临时 file:// uri 回传。 */
    private var pendingCameraUri: Uri? = null
    /** 正式版本名（真实来源是 app/build.gradle.kts 的 versionName），供 UA 与关于页读取。 */
    private val appVersionName: String by lazy {
        try {
            @Suppress("DEPRECATION")
            packageManager.getPackageInfo(packageName, 0).versionName ?: ""
        } catch (_: Exception) {
            ""
        }
    }
    private var backPending = false
    /** 页面当前是否有可预览的返回目标（设置页/二级页）；由网页通过 NativeBridge 同步。 */
    private var backPreviewAvailable = false
    /** 本次手势是否正在由页面驱动预览动画。 */
    private var backPreviewActive = false
    /** 上次下发给页面的进度，过滤掉重复值。 */
    private var lastBackProgress = -1f
    private var darkTheme by mutableStateOf(false)
    private val httpCalls = ConcurrentHashMap<String, HttpURLConnection>()
    private val abortedHttp = ConcurrentHashMap.newKeySet<String>()

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val callback = fileChooserCallback ?: return@registerForActivityResult
            fileChooserCallback = null
            val cameraUri = pendingCameraUri
            pendingCameraUri = null
            val data = result.data
            val uris: Array<Uri> = when {
                result.resultCode != RESULT_OK -> emptyArray()
                cameraUri != null -> arrayOf(cameraUri)
                data == null -> emptyArray()
                data.clipData != null -> {
                    val clip = data.clipData!!
                    Array(clip.itemCount) { clip.getItemAt(it).uri }
                }
                data.data != null -> arrayOf(data.data!!)
                else -> emptyArray()
            }
            callback.onReceiveValue(uris)
        }

    private val assetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        darkTheme = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        applySystemBarStyle(darkTheme)

        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackStarted(backEvent: BackEventCompat) {
                val view = webView ?: return
                if (!backPreviewAvailable) {
                    backPreviewActive = false
                    return
                }
                backPreviewActive = true
                lastBackProgress = -1f
                view.evaluateJavascript(
                    "window.__dscBackStarted&&window.__dscBackStarted(${backEvent.swipeEdge})",
                    null
                )
            }

            override fun handleOnBackProgressed(backEvent: BackEventCompat) {
                val view = webView ?: return
                if (!backPreviewActive) {
                    return
                }
                val progress = backEvent.progress.coerceIn(0f, 1f)
                if (kotlin.math.abs(progress - lastBackProgress) < 0.001f) {
                    return
                }
                lastBackProgress = progress
                view.evaluateJavascript(
                    "window.__dscBackProgress&&window.__dscBackProgress($progress)",
                    null
                )
            }

            override fun handleOnBackCancelled() {
                if (!backPreviewActive) {
                    return
                }
                backPreviewActive = false
                webView?.evaluateJavascript(
                    "window.__dscBackCancel&&window.__dscBackCancel()",
                    null
                )
            }

            override fun handleOnBackPressed() {
                val view = webView
                if (view == null) {
                    finish()
                    return
                }
                if (backPreviewActive) {
                    backPreviewActive = false
                    // 预览中的返回由页面收尾（滑出并执行关闭/返回二级页）；没有接管时走普通返回。
                    view.evaluateJavascript(
                        "(function(){try{if(window.__dscBackCommit){window.__dscBackCommit();return true}}catch(e){}return false})()"
                    ) { result ->
                        if (result != "true") {
                            handleOnBackPressed()
                        }
                    }
                    return
                }
                if (backPending) {
                    return
                }
                // 先让页面收起模态/侧栏/设置页等浮层；页面返回 false 才走 WebView 历史或退出。
                backPending = true
                view.evaluateJavascript(
                    "(window.__dshHandleBack ? window.__dshHandleBack() : false) === true"
                ) { result ->
                    backPending = false
                    if (result == "true") {
                        return@evaluateJavascript
                    }
                    if (view.canGoBack()) {
                        view.goBack()
                    } else {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        })

        setContent {
            DSChatTheme {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = if (darkTheme) Color(DARK_BACKGROUND) else Color.White
                ) {
                    AndroidView(
                        modifier = Modifier.fillMaxSize(),
                        factory = { context -> createWebViewContainer(context) }
                    )
                }
            }
        }

    }

    @SuppressLint("SetJavaScriptEnabled", "AddJavascriptInterface")
    private fun createWebViewContainer(context: android.content.Context): FrameLayout {
        val view = WebView(context).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(if (darkTheme) DARK_BACKGROUND else AndroidColor.WHITE)
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = false
                allowContentAccess = true
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                mediaPlaybackRequiresUserGesture = false
                builtInZoomControls = false
                displayZoomControls = false
                setSupportZoom(false)
                cacheMode = WebSettings.LOAD_DEFAULT
                userAgentString = "$userAgentString DSChat/${appVersionName.ifEmpty { "1.0.0" }}"
            }

            // 页面自带深浅色主题，关闭 WebView 的算法暗化避免二次变暗。
            if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
                WebSettingsCompat.setAlgorithmicDarkeningAllowed(settings, false)
            }

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)

                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest
                ): Boolean {
                    val url = request.url
                    if (url.host == APP_HOST) {
                        return false
                    }
                    return openExternally(url)
                }

                override fun onPageFinished(view: WebView, url: String) {
                    super.onPageFinished(view, url)
                    view.evaluateJavascript(THEME_OBSERVER_SCRIPT, null)
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: WebChromeClient.FileChooserParams?
                ): Boolean {
                    fileChooserCallback?.onReceiveValue(null)
                    fileChooserCallback = filePathCallback
                    val galleryIntent = fileChooserParams?.createIntent()
                        ?: Intent(Intent.ACTION_GET_CONTENT).apply { type = "*/*" }
                    // 页面里的 `capture` 文件输入直接开系统相机；其余走相册/文件选择器。
                    val cameraIntent = if (fileChooserParams?.isCaptureEnabled == true) {
                        try {
                            val dir = File(cacheDir, "camera").apply { mkdirs() }
                            val photo = File(dir, "IMG_${System.currentTimeMillis()}.jpg")
                            val uri = FileProvider.getUriForFile(
                                this@MainActivity,
                                "${packageName}.fileprovider",
                                photo
                            )
                            pendingCameraUri = uri
                            Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                                putExtra(MediaStore.EXTRA_OUTPUT, uri)
                                addFlags(
                                    Intent.FLAG_GRANT_READ_URI_PERMISSION or
                                        Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                                )
                            }
                        } catch (_: Exception) {
                            null
                        }
                    } else {
                        null
                    }
                    val intent = cameraIntent ?: galleryIntent
                    return try {
                        fileChooserLauncher.launch(intent)
                        true
                    } catch (_: ActivityNotFoundException) {
                        pendingCameraUri = null
                        // 没有可用相机时退回相册选择器，不要让点击完全没反应。
                        try {
                            fileChooserLauncher.launch(galleryIntent)
                            true
                        } catch (_: ActivityNotFoundException) {
                            fileChooserCallback = null
                            false
                        }
                    }
                }

            }

            addJavascriptInterface(NativeBridge(), "DSChatNative")
            addJavascriptInterface(HttpBridge(this), "DSChatHttp")
            loadUrl("https://$APP_HOST/assets/public/index.html")
        }
        this@MainActivity.webView = view
        val container = FrameLayout(context).apply {
            setBackgroundColor(if (darkTheme) DARK_BACKGROUND else AndroidColor.WHITE)
            clipChildren = true
            addView(
                view,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
        }
        bindImeInsets(container)
        webContainer = container
        return container
    }

    /**
     * 键盘动画期间用 insets 动画回调逐帧缩 WebView 容器。
     *
     * 之前交给 Compose 的 imePadding：系统把 IME inset 派发给页面时，键盘窗口已经先
     * 向上走了一段，WebView 的底边会滞后约 100px，输入框有几帧被键盘盖住，等动画
     * 结束再弹上去。这里直接监听 WindowInsetsAnimation 的 progress，让 WebView 底边
     * 和键盘上沿在同一帧移动。
     */
    private fun bindImeInsets(container: FrameLayout) {
        /*
         * 不再缩 WebView 的高度：WebView 高度一变，Chromium 要重排/重绘整页，
         * 长会话里会掉帧，输入框和正文各走各的，看起来就是页面一跳一跳。
         * 这里只把键盘高度换算成 CSS px 交给页面，由页面用 transform 平移
         * 消息区+输入框。transform 只走合成层，不触发布局，和键盘动画逐帧对齐。
         */
        fun applyIme(insets: WindowInsetsCompat) {
            val imeCss = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom.toFloat() /
                resources.displayMetrics.density
            if (kotlin.math.abs(imeCss - lastImeCss) >= 0.1f) {
                lastImeCss = imeCss
                webView?.evaluateJavascript(
                    "window.__dscImeOffset&&window.__dscImeOffset($imeCss)",
                    null
                )
            }
        }
        ViewCompat.setOnApplyWindowInsetsListener(container) { _, insets ->
            // 动画期间系统派发的是目标 inset；套用它会立刻跳到终点，输入框先飞上去、
            // 键盘再追上来。动画期间只认 onProgress 里的插值。
            if (!imeAnimationRunning) {
                applyIme(insets)
            }
            insets
        }
        ViewCompat.setWindowInsetsAnimationCallback(
            container,
            object : WindowInsetsAnimationCompat.Callback(
                WindowInsetsAnimationCompat.Callback.DISPATCH_MODE_CONTINUE_ON_SUBTREE
            ) {
                override fun onPrepare(animation: WindowInsetsAnimationCompat) {
                    super.onPrepare(animation)
                    imeAnimationRunning = true
                }

                override fun onProgress(
                    insets: WindowInsetsCompat,
                    runningAnimations: MutableList<WindowInsetsAnimationCompat>
                ): WindowInsetsCompat {
                    applyIme(insets)
                    return insets
                }

                override fun onEnd(animation: WindowInsetsAnimationCompat) {
                    super.onEnd(animation)
                    imeAnimationRunning = false
                    val root = ViewCompat.getRootWindowInsets(container)
                    root?.let(::applyIme)
                    // 键盘收起后恢复默认的 overlay 模式；下次点聊天输入框时不会残留
                    // 设置页的 adjustPan，避免聊天页被系统整体上顶一次。
                    if ((root?.getInsets(WindowInsetsCompat.Type.ime())?.bottom ?: 0) <= 0) {
                        window.setSoftInputMode(
                            WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING
                        )
                    }
                }
            }
        )
    }

    private fun openExternally(url: Uri): Boolean {
        return try {
            startActivity(Intent(Intent.ACTION_VIEW, url))
            true
        } catch (_: ActivityNotFoundException) {
            true
        }
    }

    private fun applySystemBarStyle(dark: Boolean) {
        window.decorView.setBackgroundColor(
            if (dark) DARK_BACKGROUND else AndroidColor.WHITE
        )
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }

    /**
     * 页面与原生壳的桥：同步深浅色，以及把导出的 ZIP 分片写入系统下载目录。
     * 分片必须是 3 字节的倍数，JS 端每次发送的 base64 才不会带填充。
     */
    private inner class NativeBridge {
        private var saveStream: OutputStream? = null
        private var saveUri: Uri? = null
        private var saveFile: File? = null
        private var savedPath = ""

        @JavascriptInterface
        fun setDark(dark: Boolean) {
            runOnUiThread {
                darkTheme = dark
                applySystemBarStyle(dark)
                webContainer?.setBackgroundColor(
                    if (dark) DARK_BACKGROUND else AndroidColor.WHITE
                )
            }
        }

        /** 关于页展示版本号：Android 壳用 APK 的 versionName，网页/桌面回退到构建 meta。 */
        @JavascriptInterface
        fun getVersion(): String = appVersionName

        /** 检查更新用：返回 APK 的 versionCode。 */
        @JavascriptInterface
        fun getVersionCode(): Int {
            return try {
                @Suppress("DEPRECATION")
                packageManager.getPackageInfo(packageName, 0).versionCode
            } catch (_: Exception) {
                0
            }
        }

        /** 预测性返回：页面同步当前返回是否有可预览的动画（"none" 表示没有）。 */
        @JavascriptInterface
        fun setBackPreview(mode: String) {
            runOnUiThread {
                backPreviewAvailable = mode.isNotEmpty() && mode != "none"
            }
        }

        /** 轻触反馈：只给主要操作，避免每个按钮都震动。 */
        @JavascriptInterface
        fun haptic(kind: String) {
            runOnUiThread {
                val effect = when (kind) {
                    "confirm" -> HapticFeedbackConstants.CONFIRM
                    "longPress" -> HapticFeedbackConstants.LONG_PRESS
                    else -> HapticFeedbackConstants.VIRTUAL_KEY
                }
                webView?.performHapticFeedback(effect)
            }
        }

        /**
         * 聊天输入框：键盘是 overlay，页面自己用 transform 跟随；
         * 设置/搜索等表单输入：交给系统 adjustPan 把窗口顶起来，页面的“眼睛/滚动”
         * 逻辑不参与，避免在固定定位的设置页里强制滚动导致 WebView 画面空白。
         */
        @JavascriptInterface
        fun setImeMode(chat: Boolean) {
            runOnUiThread {
                window.setSoftInputMode(
                    if (chat) {
                        WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING
                    } else {
                        WindowManager.LayoutParams.SOFT_INPUT_ADJUST_PAN
                    }
                )
            }
        }

        /** 思考强度档位：振幅和时长随 level 增大，最高档比最低档明显更重。 */
        @JavascriptInterface
        fun hapticLevel(level: Int, max: Int) {
            runOnUiThread {
                val fraction = if (max <= 0) 0f else {
                    (level.toFloat() / max).coerceIn(0f, 1f)
                }
                val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    getSystemService(VibratorManager::class.java)?.defaultVibrator
                } else {
                    @Suppress("DEPRECATION")
                    getSystemService(VIBRATOR_SERVICE) as? Vibrator
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                    vibrator?.hasVibrator() == true &&
                    vibrator.hasAmplitudeControl()
                ) {
                    val duration = (10L + 16L * fraction).toLong()
                    val amplitude = (55 + 200 * fraction).toInt().coerceIn(1, 255)
                    vibrator.vibrate(VibrationEffect.createOneShot(duration, amplitude))
                } else {
                    val effect = when {
                        fraction >= 0.66f -> HapticFeedbackConstants.LONG_PRESS
                        fraction >= 0.33f -> HapticFeedbackConstants.CONTEXT_CLICK
                        else -> HapticFeedbackConstants.VIRTUAL_KEY
                    }
                    webView?.performHapticFeedback(effect)
                }
            }
        }

        @JavascriptInterface
        fun beginSave(name: String): Boolean = synchronized(this) {
            abortSaveLocked()
            val safeName = name.trim()
                .replace(Regex("[\\\\/:*?\"<>|]"), "_")
                .ifEmpty { "chat-export.zip" }
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                        put(MediaStore.Downloads.MIME_TYPE, "application/zip")
                        put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                        put(MediaStore.Downloads.IS_PENDING, 1)
                    }
                    val uri = contentResolver.insert(
                        MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                        values
                    ) ?: return false
                    val stream = contentResolver.openOutputStream(uri)
                    if (stream == null) {
                        contentResolver.delete(uri, null, null)
                        return false
                    }
                    saveUri = uri
                    saveStream = stream
                    savedPath = "Download/$safeName"
                } else {
                    @Suppress("DEPRECATION")
                    val publicDir = Environment.getExternalStoragePublicDirectory(
                        Environment.DIRECTORY_DOWNLOADS
                    )
                    @Suppress("DEPRECATION")
                    val dir = if (publicDir.canWrite()) {
                        publicDir
                    } else {
                        getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                    }
                    if (dir == null) {
                        return false
                    }
                    dir.mkdirs()
                    val target = File(dir, safeName)
                    saveFile = target
                    saveStream = FileOutputStream(target)
                    savedPath = target.absolutePath
                }
                true
            } catch (_: Exception) {
                abortSaveLocked()
                false
            }
        }

        @JavascriptInterface
        fun appendSave(base64: String): Boolean = synchronized(this) {
            val stream = saveStream ?: return false
            try {
                stream.write(Base64.decode(base64, Base64.NO_WRAP))
                true
            } catch (_: Exception) {
                abortSaveLocked()
                false
            }
        }

        @JavascriptInterface
        fun endSave(): String = synchronized(this) {
            val stream = saveStream ?: return "ERR:no active save"
            return try {
                stream.flush()
                stream.close()
                saveStream = null
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    saveUri?.let { uri ->
                        contentResolver.update(
                            uri,
                            ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) },
                            null,
                            null
                        )
                    }
                }
                saveUri = null
                saveFile = null
                savedPath
            } catch (error: Exception) {
                abortSaveLocked()
                "ERR:${error.message ?: "save failed"}"
            }
        }

        @JavascriptInterface
        fun abortSave() {
            synchronized(this) { abortSaveLocked() }
        }

        private fun abortSaveLocked() {
            runCatching { saveStream?.close() }
            saveStream = null
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                saveUri?.let { uri -> runCatching { contentResolver.delete(uri, null, null) } }
            } else {
                saveFile?.let { file -> runCatching { file.delete() } }
            }
            saveUri = null
            saveFile = null
            savedPath = ""
        }
    }

    /**
     * OpenAI 协议的 HTTP 请求走原生，绕开 WebView 的 CORS 预检。
     * 火山方舟等服务的 Access-Control-Allow-Headers 不包含 Authorization，
     * 浏览器 fetch 会在发请求前就失败；原生 HttpURLConnection 没有这个限制。
     */
    private inner class HttpBridge(private val view: WebView) {
        @JavascriptInterface
        fun start(id: String, url: String, method: String, headersJson: String, body: String) {
            if (id.isBlank()) {
                return
            }
            val thread = Thread {
                runHttp(id, url, method, headersJson, body)
            }
            thread.isDaemon = true
            thread.start()
        }

        @JavascriptInterface
        fun abort(id: String) {
            val connection = httpCalls.remove(id)
            if (connection != null) {
                runCatching { connection.disconnect() }
                return
            }
            // 请求线程可能还没建立连接：先记下，2 秒后清理，避免 id 残留。
            abortedHttp.add(id)
            view.postDelayed({ abortedHttp.remove(id) }, 2_000)
        }

        private fun runHttp(
            id: String,
            url: String,
            method: String,
            headersJson: String,
            body: String
        ) {
            if (abortedHttp.remove(id)) {
                return
            }
            var connection: HttpURLConnection? = null
            try {
                val target = URL(url)
                require(target.protocol == "http" || target.protocol == "https") {
                    "Only http(s) URLs are supported"
                }
                val requestMethod = method.ifBlank { "POST" }.uppercase()
                require(requestMethod in setOf("GET", "POST", "PUT", "PATCH", "DELETE")) {
                    "Unsupported HTTP method"
                }
                connection = (target.openConnection() as HttpURLConnection).apply {
                    this.requestMethod = requestMethod
                    connectTimeout = 15_000
                    readTimeout = 300_000
                    instanceFollowRedirects = true
                    useCaches = false
                    // SSE 必须按原始字节交给页面，不能被 gzip 包装。
                    setRequestProperty("Accept-Encoding", "identity")
                }
                httpCalls[id] = connection
                if (abortedHttp.remove(id)) {
                    connection.disconnect()
                    return
                }

                val headers = JSONObject(headersJson)
                for (key in headers.keys()) {
                    if (key.equals("Content-Length", true) ||
                        key.equals("Host", true) ||
                        key.equals("Connection", true) ||
                        key.equals("Accept-Encoding", true)
                    ) {
                        continue
                    }
                    connection.setRequestProperty(key, headers.optString(key))
                }

                if (body.isNotEmpty() && requestMethod != "GET") {
                    val bytes = body.toByteArray(Charsets.UTF_8)
                    connection.doOutput = true
                    connection.setFixedLengthStreamingMode(bytes.size)
                    connection.outputStream.use { stream -> stream.write(bytes) }
                }

                val status = connection.responseCode
                val headerJson = JSONObject()
                connection.headerFields?.forEach { (name, values) ->
                    if (name != null && !values.isNullOrEmpty()) {
                        headerJson.put(name, values.joinToString(", "))
                    }
                }
                postEvent(
                    JSONObject().apply {
                        put("id", id)
                        put("type", "headers")
                        put("status", status)
                        put("statusText", connection.responseMessage ?: "")
                        put("headers", headerJson)
                    }
                )

                val stream = if (status in 200..299) {
                    connection.inputStream
                } else {
                    connection.errorStream
                }
                stream?.use { input ->
                    val buffer = ByteArray(8192)
                    val pending = ByteArrayOutputStream()
                    var lastFlush = System.currentTimeMillis()

                    fun flush() {
                        if (pending.size() == 0) {
                            return
                        }
                        val data = Base64.encodeToString(
                            pending.toByteArray(),
                            Base64.NO_WRAP
                        )
                        pending.reset()
                        lastFlush = System.currentTimeMillis()
                        postEvent(
                            JSONObject().apply {
                                put("id", id)
                                put("type", "chunk")
                                put("data", data)
                            }
                        )
                    }

                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) {
                            break
                        }
                        pending.write(buffer, 0, read)
                        if (pending.size() >= 4096 ||
                            System.currentTimeMillis() - lastFlush >= 20
                        ) {
                            flush()
                        }
                    }
                    flush()
                }
                postEvent(
                    JSONObject().apply {
                        put("id", id)
                        put("type", "end")
                    }
                )
            } catch (error: Exception) {
                postEvent(
                    JSONObject().apply {
                        put("id", id)
                        put("type", "error")
                        put("message", error.message ?: error.javaClass.simpleName)
                    }
                )
            } finally {
                httpCalls.remove(id)
                abortedHttp.remove(id)
                runCatching { connection?.disconnect() }
            }
        }

        private fun postEvent(event: JSONObject) {
            val raw = JSONObject.quote(event.toString())
            view.post {
                try {
                    view.evaluateJavascript(
                        "window.__dscHttpEvent&&window.__dscHttpEvent($raw)",
                        null
                    )
                } catch (_: Exception) {
                    // WebView 已销毁
                }
            }
        }
    }

    override fun onDestroy() {
        httpCalls.values.forEach { connection -> runCatching { connection.disconnect() } }
        httpCalls.clear()
        abortedHttp.clear()
        webView?.let {
            it.removeJavascriptInterface("DSChatNative")
            it.removeJavascriptInterface("DSChatHttp")
            it.destroy()
        }
        webView = null
        webContainer = null
        super.onDestroy()
    }

    private companion object {
        const val APP_HOST = "appassets.androidplatform.net"
        const val DARK_BACKGROUND = 0xFF0F0F0F.toInt()

        /** 把页面的实际主题同步给状态栏；页面切换主题时也会触发。 */
        const val THEME_OBSERVER_SCRIPT = """
            (function () {
              function tell() {
                try {
                  var body = document.body;
                  if (!body || !window.DSChatNative) return;
                  var dark = body.classList.contains('dark') ||
                    body.hasAttribute('data-ds-dark-theme');
                  window.DSChatNative.setDark(dark);
                } catch (e) {}
              }
              tell();
              if (document.body) {
                new MutationObserver(tell).observe(document.body, {
                  attributes: true,
                  attributeFilter: ['class', 'data-ds-dark-theme']
                });
              }
            })();
        """
    }
}
