# Blockbench 가 실제로 만든 큐브 메시의 (꼭짓점 위치, UV) 를 읽어서
# 우리 미리보기(faceQuad) 규칙과 똑같은지 숫자로 비교
import sys, json
from playwright.sync_api import sync_playwright
text = open(sys.argv[1]).read()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    pg = b.new_page(viewport={'width': 1400, 'height': 900})
    pg.goto('https://web.blockbench.net/', timeout=90000)
    pg.wait_for_function('typeof Codecs !== "undefined" && typeof loadModelFile === "function"', timeout=90000)
    pg.wait_for_timeout(2000)
    res = pg.evaluate('''(text) => {
      loadModelFile({content: text, path: 'model.bbmodel', name: 'model.bbmodel'});
      const size = Texture.all[0].width;
      function quad(f, t, d) {
        switch (d) {
          case 'north': return [[t[0], t[1], f[2]], [f[0], t[1], f[2]], [f[0], f[1], f[2]], [t[0], f[1], f[2]]];
          case 'south': return [[f[0], t[1], t[2]], [t[0], t[1], t[2]], [t[0], f[1], t[2]], [f[0], f[1], t[2]]];
          case 'west': return [[f[0], t[1], f[2]], [f[0], t[1], t[2]], [f[0], f[1], t[2]], [f[0], f[1], f[2]]];
          case 'east': return [[t[0], t[1], t[2]], [t[0], t[1], f[2]], [t[0], f[1], f[2]], [t[0], f[1], t[2]]];
          case 'up': return [[f[0], t[1], f[2]], [t[0], t[1], f[2]], [t[0], t[1], t[2]], [f[0], t[1], t[2]]];
          default: return [[f[0], f[1], t[2]], [t[0], f[1], t[2]], [t[0], f[1], f[2]], [f[0], f[1], f[2]]];
        }
      }
      const dirOf = (n) => { const a=[Math.abs(n.x),Math.abs(n.y),Math.abs(n.z)]; const m=Math.max(...a);
        if (m===a[0]) return n.x>0?'east':'west'; if (m===a[1]) return n.y>0?'up':'down'; return n.z>0?'south':'north'; };
      let checked = 0, bad = 0; const samples = [];
      for (const cube of Cube.all) {
        const mesh = cube.mesh; mesh.updateMatrixWorld(true);
        const g = mesh.geometry, P = g.attributes.position, U = g.attributes.uv, N = g.attributes.normal;
        // 세계 좌표 → 모델 좌표 오프셋: 메시 꼭짓점 최소값 = cube.from
        const V = new THREE.Vector3(); const pts = [];
        let mn = [1e9,1e9,1e9];
        for (let i=0;i<P.count;i++){ V.fromBufferAttribute(P,i); mesh.localToWorld(V); pts.push(V.clone()); mn=[Math.min(mn[0],V.x),Math.min(mn[1],V.y),Math.min(mn[2],V.z)]; }
        const off = [cube.from[0]-mn[0], cube.from[1]-mn[1], cube.from[2]-mn[2]];
        const nm = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
        for (let i=0;i<P.count;i++){
          const n = new THREE.Vector3().fromBufferAttribute(N,i).applyMatrix3(nm);
          const d = dirOf(n); const face = cube.faces[d];
          if (!face || face.texture === null || face.texture === false) continue;
          const pos = [pts[i].x+off[0], pts[i].y+off[1], pts[i].z+off[2]];
          const q = quad(cube.from, cube.to, d);
          const [u1,v1,u2,v2] = face.uv; const uvs = [[u1,v1],[u2,v1],[u2,v2],[u1,v2]];
          let bi=0, bd=1e9; q.forEach((c,k)=>{ const dd=Math.hypot(c[0]-pos[0],c[1]-pos[1],c[2]-pos[2]); if(dd<bd){bd=dd;bi=k;} });
          const got = [U.getX(i)*size, (1-U.getY(i))*size];
          const exp = uvs[bi];
          checked++;
          if (Math.abs(got[0]-exp[0])>0.01 || Math.abs(got[1]-exp[1])>0.01 || bd>0.01) { bad++; if (samples.length<8) samples.push({d, pos, got, exp, bd}); }
        }
      }
      return {checked, bad, samples};
    }''', text)
    print(json.dumps(res))
    b.close()
