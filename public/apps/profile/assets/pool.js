// The centred, stationary view of the tiled pool from Profile01.
(() => {
  const pool = document.querySelector('.zima-pool');
  const floor = pool.querySelector('.pool-floor');
  const walls = pool.querySelector('.pool-walls');
  const edge = pool.querySelector('.pool-edge');
  const rim = pool.querySelector('.pool-rim');
  const depths = [0, .168, .314, .454, .578, .697, .805, .908, 1];

  new ResizeObserver(([entry]) => {
    const {width, height} = entry.contentRect;
    if (!width || !height) return;
    const cx = width / 2;
    const cy = height / 2;
    const gap = width >= 900 ? 28 : 12;
    const scale = width >= 900 ? .8 : width >= 600 ? .85 : .9;
    const tile = width >= 600 ? 36 : 28;
    const left = cx - (cx - gap) * scale;
    const right = width - left;
    const top = cy - (cy - gap) * scale;
    const bottom = height - top;
    const rectangle = (x,y) => `M${x} ${y}H${width-x}V${height-y}H${x}Z`;
    const tiles = [];
    const joints = [];

    // Extend each floor seam to its matching joint on the pool rim.
    for (let x = cx - Math.floor((cx-left)/tile)*tile; x <= right; x += tile) {
      const outerX = cx + (x-cx)/scale;
      tiles.push(`M${x} ${top}V${bottom}`);
      joints.push(`M${outerX} ${gap}L${x} ${top}M${outerX} ${height-gap}L${x} ${bottom}`);
    }
    for (let y = Math.ceil(top/tile)*tile; y <= bottom; y += tile) {
      const outerY = cy + (y-cy)/scale;
      tiles.push(`M${left} ${y}H${right}`);
      joints.push(`M${gap} ${outerY}L${left} ${y}M${width-gap} ${outerY}L${right} ${y}`);
    }
    for (let row = 1; row < 12; row++) {
      const position = row * (depths.length-1) / 12;
      const i = Math.floor(position);
      const depth = depths[i] + (depths[i+1]-depths[i]) * (position-i);
      joints.push(rectangle(gap+(left-gap)*depth, gap+(top-gap)*depth));
    }
    for (const [x,outerX] of [[left,gap],[right,width-gap]]) {
      for (const [y,outerY] of [[top,gap],[bottom,height-gap]]) {
        joints.push(`M${outerX} ${outerY}L${x} ${y}`);
      }
    }

    floor.setAttribute('d',tiles.join(''));
    walls.setAttribute('d',joints.join(''));
    edge.setAttribute('d',rectangle(left,top));
    rim.setAttribute('d',rectangle(gap,gap));
  }).observe(pool);
})();
