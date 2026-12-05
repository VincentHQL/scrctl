/**
 * Device wall policy, modelled on QtScrcpy's DeviceTile / DeviceGridWidget:
 * - streams are small (see PROFILES.wall) and only tiles inside the viewport are decoded;
 * - the thumbnail is repainted at a low rate, extra decoded frames are dropped;
 * - nothing is decoded while the window is minimized or hidden.
 */

/** Thumbnail repaint rate (ThumbnailFps in QtScrcpy). */
export const THUMBNAIL_FPS = 5

/** Canvas height of a thumbnail; the stream is already at most 640 px, this keeps big phones small. */
export const THUMBNAIL_MAX_HEIGHT = 480

/** Tiles slightly outside of the viewport already start decoding so scrolling feels instant. */
export const VIEWPORT_MARGIN = '120px'

/** Automatic restarts of a wall stream that died while its device is still online. */
export const MAX_STREAM_RETRIES = 3
export const STREAM_RETRY_DELAY_MS = 4000
/** How often a wall tile rechecks after yielding to a phone companion relay. */
export const COMPANION_WAIT_MS = 8000
