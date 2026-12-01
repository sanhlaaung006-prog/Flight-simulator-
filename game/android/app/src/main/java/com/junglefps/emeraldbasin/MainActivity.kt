package com.junglefps.emeraldbasin

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.WindowManager
import kotlin.math.abs
import kotlin.math.sqrt

/**
 * Thin Android shell over the Rust engine (libjunglefps.so).
 *
 * The Rust side owns EVERYTHING game-related: world generation, physics,
 * simulation and the software rasterizer. Kotlin only provides a window,
 * touch input and a HUD overlay.
 *
 * Controls:
 *   left-half drag  = virtual stick (walk). Push rim = sprint.
 *   left-half tap   = toggle crouch
 *   right-half drag = look around
 *   right-half tap  = jump
 *   volume buttons  = not used
 */
class MainActivity : Activity() {

    companion object {
        init {
            System.loadLibrary("junglefps")
        }
    }

    private external fun nativeInit(seed: Long): Int
    private external fun nativeStep(dt: Float): Int
    private external fun nativeKey(code: Int, down: Int): Int
    private external fun nativeLook(dx: Float, dy: Float): Int
    private external fun nativeRenderPixels(out: ByteArray, width: Int, height: Int): Int
    private external fun nativePlayerInfo(out: FloatArray): Int
    private external fun nativeLocationName(): String?

    private lateinit var gameView: GameView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(
            WindowManager.LayoutParams.FLAG_FULLSCREEN or
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        )
        gameView = GameView(this, ::nativeInit, ::nativeStep, ::nativeKey, ::nativeLook,
            ::nativeRenderPixels, ::nativePlayerInfo, ::nativeLocationName)
        setContentView(gameView)
        hideSystemBars()
    }

    override fun onResume() {
        super.onResume()
        hideSystemBars()
    }

    override fun onDestroy() {
        gameView.stop()
        super.onDestroy()
    }

    private fun hideSystemBars() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false)
            window.insetsController?.let { ic ->
                ic.hide(android.view.WindowInsets.Type.systemBars())
                ic.systemBarsBehavior =
                    android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility =
                android.view.View.SYSTEM_UI_FLAG_FULLSCREEN or
                android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
                android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        }
    }
}

private const val KEY_FORWARD = 0
private const val KEY_BACK = 1
private const val KEY_LEFT = 2
private const val KEY_RIGHT = 3
private const val KEY_SPRINT = 4
private const val KEY_JUMP = 5
private const val KEY_CROUCH = 6

class GameView(
    context: Activity,
    private val nativeInit: (Long) -> Int,
    private val nativeStep: (Float) -> Int,
    private val nativeKey: (Int, Int) -> Int,
    private val nativeLook: (Float, Float) -> Int,
    private val nativeRenderPixels: (ByteArray, Int, Int) -> Int,
    private val nativePlayerInfo: (FloatArray) -> Int,
    private val nativeLocationName: () -> String?,
) : SurfaceView(context), SurfaceHolder.Callback, Runnable {

    private val widthPx = 960
    private val heightPx = 540
    private val pixels = ByteArray(widthPx * heightPx * 3)
    private val argb = IntArray(widthPx * heightPx)
    private var bitmap: Bitmap? = null

    @Volatile
    private var running = false
    private var renderThread: Thread? = null

    // touch state
    private var movePointerId = -1
    private var lookPointerId = -1
    private var moveStartX = 0f
    private var moveStartY = 0f
    private var moveStartTime = 0L
    private var lookLastX = 0f
    private var lookLastY = 0f
    private var lookDownX = 0f
    private var lookDownY = 0f
    private var lookDownTime = 0L
    private var crouchOn = false

    private val hudPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        textSize = 34f
        setShadowLayer(6f, 0f, 2f, Color.BLACK)
    }
    private val barPaint = Paint().apply { color = Color.rgb(96, 200, 120) }
    private val barBgPaint = Paint().apply { color = Color.argb(140, 0, 0, 0) }
    private val dimPaint = Paint().apply { color = Color.argb(160, 0, 0, 0) }

    init {
        holder.addCallback(this)
        isFocusable = true
        isFocusableInTouchMode = true
        keepScreenOn = true
    }

    override fun surfaceCreated(holder: SurfaceHolder) {
        nativeInit(20261130L)
        bitmap = Bitmap.createBitmap(widthPx, heightPx, Bitmap.Config.ARGB_8888)
        running = true
        renderThread = Thread(this, "junglefps-render").also { it.start() }
    }

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, w: Int, h: Int) = Unit

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        running = false
        renderThread?.join(1500)
        renderThread = null
        bitmap?.recycle()
        bitmap = null
    }

    fun stop() {
        running = false
    }

    override fun run() {
        var last = System.nanoTime()
        var hudTick = 0
        var stamina = 1f
        var location: String? = "wilderness"
        val info = FloatArray(7)
        while (running) {
            val now = System.nanoTime()
            var dt = (now - last) / 1e9f
            last = now
            if (dt > 0.1f) dt = 0.1f

            nativeStep(dt)

            val rc = nativeRenderPixels(pixels, widthPx, heightPx)
            val canvas: Canvas? = holder.lockCanvas()
            if (canvas != null) {
                try {
                    if (rc == 0) {
                        val bmp = bitmap
                        if (bmp != null) {
                            var i = 0
                            var o = 0
                            while (i < argb.size) {
                                val b0 = pixels[o].toInt() and 0xFF
                                val b1 = pixels[o + 1].toInt() and 0xFF
                                val b2 = pixels[o + 2].toInt() and 0xFF
                                argb[i] = (0xFF shl 24) or (b0 shl 16) or (b1 shl 8) or b2
                                i++
                                o += 3
                            }
                            bmp.setPixels(argb, 0, widthPx, 0, 0, widthPx, heightPx)
                            canvas.drawBitmap(bmp, 0f, 0f, null)
                        }
                    } else {
                        canvas.drawColor(Color.rgb(18, 22, 26))
                        hudPaint.textAlign = Paint.Align.CENTER
                        canvas.drawText("loading world…", width / 2f, height / 2f, hudPaint)
                        hudPaint.textAlign = Paint.Align.LEFT
                    }

                    // HUD -------------------------------------------------
                    if (hudTick % 12 == 0) {
                        if (nativePlayerInfo(info) == 1) stamina = info[5]
                        location = nativeLocationName() ?: "wilderness"
                    }
                    hudTick++

                    // top-left: location
                    canvas.drawRect(0f, 0f, 460f, 64f, dimPaint)
                    canvas.drawText(location ?: "wilderness", 18f, 44f, hudPaint)

                    // bottom-left: stamina bar
                    val barW = 260f
                    canvas.drawRect(18f, height - 54f, 18f + barW, height - 30f, barBgPaint)
                    canvas.drawRect(18f, height - 54f, 18f + barW * stamina.coerceIn(0f, 1f), height - 30f, barPaint)

                    // controls hint (first 6 seconds)
                    if (hudTick < 200) {
                        hudPaint.textSize = 24f
                        hudPaint.alpha = 190
                        canvas.drawText("left drag: move   right drag: look   tap: jump / crouch", 18f, height - 70f, hudPaint)
                        hudPaint.textSize = 34f
                        hudPaint.alpha = 255
                    }
                } finally {
                    holder.unlockCanvasAndPost(canvas)
                }
            }
            // cap ~30 fps
            val frameNanos = System.nanoTime() - now
            val sleepMs = (33_000_000L - frameNanos) / 1_000_000L
            if (sleepMs > 0) Thread.sleep(sleepMs)
        }
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        val action = event.actionMasked
        when (action) {
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN -> {
                val index = if (action == MotionEvent.ACTION_DOWN) 0 else event.actionIndex
                val x = event.getX(index)
                val y = event.getY(index)
                val id = event.getPointerId(index)
                if (x < width / 2f && movePointerId == -1) {
                    movePointerId = id
                    moveStartX = x
                    moveStartY = y
                    moveStartTime = System.currentTimeMillis()
                } else if (x >= width / 2f && lookPointerId == -1) {
                    lookPointerId = id
                    lookLastX = x
                    lookLastY = y
                    lookDownX = x
                    lookDownY = y
                    lookDownTime = System.currentTimeMillis()
                }
            }
            MotionEvent.ACTION_MOVE -> {
                for (i in 0 until event.pointerCount) {
                    val id = event.getPointerId(i)
                    val x = event.getX(i)
                    val y = event.getY(i)
                    if (id == movePointerId) {
                        val dx = x - moveStartX
                        val dy = y - moveStartY
                        val maxR = 130f
                        val mag = sqrt(dx * dx + dy * dy).coerceAtLeast(1e-3f)
                        val nx = dx / maxR
                        val ny = dy / maxR
                        setMoveKeys(nx, ny)
                        nativeKey(KEY_SPRINT, if (mag > maxR * 0.85f) 1 else 0)
                    } else if (id == lookPointerId) {
                        val dx = x - lookLastX
                        val dy = y - lookLastY
                        nativeLook(dx * 1.35f, dy * 1.35f)
                        lookLastX = x
                        lookLastY = y
                    }
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_POINTER_UP, MotionEvent.ACTION_CANCEL -> {
                val index = event.actionIndex
                val id = event.getPointerId(index)
                val x = event.getX(index)
                val y = event.getY(index)
                val dt = System.currentTimeMillis() - if (id == movePointerId) moveStartTime else lookDownTime
                if (id == movePointerId) {
                    val moved = sqrt((x - moveStartX) * (x - moveStartX) + (y - moveStartY) * (y - moveStartY))
                    if (dt < 260 && moved < 26f) {
                        crouchOn = !crouchOn
                        nativeKey(KEY_CROUCH, if (crouchOn) 1 else 0)
                    }
                    movePointerId = -1
                    setMoveKeys(0f, 0f)
                    nativeKey(KEY_SPRINT, 0)
                } else if (id == lookPointerId) {
                    val moved = sqrt((x - lookDownX) * (x - lookDownX) + (y - lookDownY) * (y - lookDownY))
                    if (dt < 260 && moved < 26f) {
                        nativeKey(KEY_JUMP, 1) // tap = jump (edge-triggered in Rust)
                    }
                    lookPointerId = -1
                }
            }
        }
        return true
    }

    private fun setMoveKeys(nx: Float, ny: Float) {
        val dead = 0.22f
        nativeKey(KEY_FORWARD, if (ny < -dead) 1 else 0)
        nativeKey(KEY_BACK, if (ny > dead) 1 else 0)
        nativeKey(KEY_LEFT, if (nx < -dead) 1 else 0)
        nativeKey(KEY_RIGHT, if (nx > dead) 1 else 0)
    }
}
