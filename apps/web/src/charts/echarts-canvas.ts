// Draws to a canvas instead of SVG, for a picture to keep. Loaded only when
// one is asked for.
import { init, use } from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import "./echarts.ts";

use([CanvasRenderer]);

export { init };
