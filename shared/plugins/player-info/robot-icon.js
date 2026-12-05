export function drawRobotIcon(graphics, color) {
  graphics.clear();
  graphics.drawRect(5, 3, 18, 12, null, color, 1.5);
  graphics.drawLine(14, 0, 14, 3, color, 1.5);
  graphics.drawCircle(10, 8, 1.3, color);
  graphics.drawCircle(18, 8, 1.3, color);
  graphics.drawLine(10, 12, 18, 12, color, 1);
  graphics.drawLine(2, 6, 2, 12, color, 1.5);
  graphics.drawLine(26, 6, 26, 12, color, 1.5);
}
