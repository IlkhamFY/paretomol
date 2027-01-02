import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { ChevronRight, Minus, Plus, RotateCcw } from 'lucide-react';
import type { Molecule } from '../../utils/types';
import type { FDADrug } from '../../utils/fda_reference';

// Exact polygon coordinates from the supporting information of:
// Daina, A. & Zoete, V., ChemMedChem 11, 1117–1121 (2016).
// Format: [tpsa, wlogp] pairs. Axis: x = TPSA (Å²), y = WLogP.
const GIA_COORDS: [number, number][] = [[97.80552243681136,-2.227039047489081],[101.88198219217963,-2.1900004937640487],[105.83667285876659,-2.1352635055090943],[109.65398707923741,-2.063044104609906],[113.31885965832892,-1.9736273080479292],[116.81682701829244,-1.8673660030685453],[120.13408428002757,-1.7446795544963347],[123.25753974463277,-1.6060521496937052],[126.17486656036041,-1.452030887694577],[128.87455137106866,-1.2832236200544374],[131.3459397541782,-1.100296551937959],[133.57927826881107,-0.903971612911568],[135.56575294816514,-0.6950236078172709],[137.29752408421504,-0.4742771589719089],[138.76775716745777,-0.2426034517596168],[139.97064985959926,-0.0009167964611120461],[140.90145489273314,0.2498289801112721],[141.556498804638,0.5086442989322527],[141.9331964362546,0.7745077341799151],[142.03006113412775,1.0463700443367885],[141.84671061754818,1.323158313066756],[141.38386848723997,1.6037801835256746],[140.64336136963902,1.88712816939478],[139.628111708033,2.1720840256232266],[138.34212622901268,2.457523161630431],[136.790480129753,2.7423190795513075],[134.97929704852805,3.025347820008701],[132.91572489750854,3.3054923978675586],[130.60790765321815,3.5816472104649564],[128.06495321597865,3.8527224009187018],[125.29689746518848,4.1176481592945535],[122.31466465229157,4.375378944657261],[119.13002428774791,4.624897611343],[115.75554469215258,4.865219423168597],[112.20454339481628,5.095395939735363],[108.49103457556141,5.314518759490062],[104.62967375715677,5.521723104770812],[100.63569996666462,5.716191234689457],[96.52487559396305,5.8971556723812375],[92.313424184794,6.063902233885377],[88.0179664138405,6.215772846702879],[83.6554544905163,6.352168146908026],[79.2431052563408,6.472549844564003],[74.79833223793057,6.576442848107324],[70.3386769237657,6.663437139317204],[65.88173953594848,6.733189391470147],[61.445109570167645,6.785424324293678],[57.04629637799464,6.8199357903718125],[52.7026600654724,6.836587588714733],[48.43134298070782,6.83531400228186],[44.24920206085525,6.816120057336999],[40.17274230548697,6.779081503611968],[36.218051638900036,6.7243445153570125],[32.400737418429216,6.652125114457824],[28.735864839337697,6.562708317895847],[25.237897479374148,6.456447012916463],[21.92064021763908,6.333760564344252],[18.79718475303387,6.195133159541625],[15.879857937306236,6.0411118975424944],[13.180173126598005,5.872304629902357],[10.708784743488392,5.689377561785878],[8.475446228855569,5.493052622759485],[6.488971549501496,5.284104617665191],[4.757200413451594,5.063358168819828],[3.286967330208895,4.8316844616075345],[2.084074638067364,4.589997806309031],[1.1532696049334672,4.339252029736645],[0.4982256930286379,4.0804367109156665],[0.12152806141202838,3.8145732756680006],[0.024663363538902687,3.5427109655111297],[0.2080138801184492,3.265922696781163],[0.6708560104266521,2.9853008263222423],[1.4113631280275918,2.701952840453139],[2.426612789633675,2.416996984224689],[3.7125982686539536,2.1315578482174877],[5.264244367913619,1.846761930296613],[7.0754274491385845,1.5637331898392164],[9.138999600158078,1.2835886119803601],[11.4468168444485,1.0074337993829612],[13.989771281687991,0.7363586089292161],[16.75782703247815,0.4714328505533679],[19.740059845375065,0.21370206519065607],[22.92470020991869,-0.03581660149508132],[26.29917980551407,-0.27613841332067823],[29.85018110285037,-0.506314929887444],[33.563689922105276,-0.7254377496421445],[37.425050740509896,-0.9326420949228948],[41.419024531002,-1.127110224841536],[45.529848903703616,-1.3080746625333208],[49.7413003128726,-1.4748212240374596],[54.0367580838262,-1.6266918368549592],[58.39927000715034,-1.7630871370601089],[62.81161924132584,-1.8834688347160848],[67.25639225973609,-1.9873618382594065],[71.71604757390092,-2.074356129469285],[76.17298496171819,-2.144108381622228],[80.609614927499,-2.196343314445759],[85.00842811967199,-2.2308547805238947],[89.35206443219425,-2.247506578866816],[93.62338151695882,-2.2462329924339417],[97.80552243681143,-2.2270390474890807]];
const BBB_COORDS: [number, number][] = [[40.97017925131679,0.4062562899766126],[43.53440363567211,0.4169942065264866],[46.077057183913354,0.4386559712786629],[48.58810520411346,0.4711560951439837],[51.05763773692548,0.5143663149814472],[53.47590866566447,0.5681160997942261],[55.83337417977759,0.6321933237376053],[58.120730439904186,0.7063451032827793],[60.328950295879224,0.7902787952326094],[62.449318912770856,0.8836631516506256],[64.47346816435247,0.9861296271452998],[66.39340965827392,1.0972738333503356],[68.20156626259653,1.2166571348607977],[69.8908020092712,1.3438083803266692],[71.45445025654422,1.4782257618719723],[72.88633999914657,1.61937879550121],[74.1808202224323,1.766710414677333],[75.33278220435197,1.9196391688088683],[76.33767967724427,2.07756151796976],[77.19154676987765,2.239854214795729],[77.89101365893231,2.405876764156885],[78.43331986815312,2.5749739508993854],[78.81632516268847,2.7464784256803143],[79.03851799561927,2.9197133386906526],[79.09902147334422,3.093995010872254],[78.99759681627812,3.2686356320867374],[78.73464430120595,3.442945975587881],[78.31120168157305,3.6162381180847065],[77.72894009194661,3.7878281546604287],[76.99015745281086,3.9570388978327133],[76.09776940172482,4.1232025501032945],[75.05529778663279,4.285663339449613],[73.86685676673952,4.4437801073573935],[72.53713657580352,4.596928839180382],[71.071385011927,4.744505126841076],[69.47538672689447,4.885926554153269],[67.75544039679461,5.020634995352665],[65.91833386402362,5.148098817764284],[63.97131734877222,5.267814979913747],[61.92207483571886,5.3793110168021645],[59.77869374885272,5.482146904509627],[57.549633034105966,5.575916796768607],[55.243689775758746,5.660250626653745],[52.86996447836648,5.734815567066945],[50.43782515122604,5.799317344253877],[47.956870337122915,5.853501399168046],[45.43689123126793,5.897153892099043],[42.8878330399229,5.930102546600198],[40.319755731215174,5.952217329385],[37.74279433303931,5.9634109635090855],[35.167118934732244,5.963639272812449],[32.602894550376924,5.952901356262576],[30.06024100213569,5.931239591510399],[27.54919298193556,5.898739467645077],[25.079660449123548,5.855529247807613],[22.66138952038456,5.801779462994835],[20.303924006271433,5.7377022390514565],[18.016567746144844,5.663550459506283],[15.808347890169804,5.579616767556452],[13.687979273278186,5.486232411138436],[11.663830021696565,5.38376593564376],[9.743888527775118,5.272621729438726],[7.935731923452518,5.153238427928264],[6.2464961767778435,5.026087182462394],[4.682847929504812,4.8916698009170885],[3.2509581869024937,4.750516767287851],[1.9564779636167104,4.603185148111728],[0.8045159816970635,4.450256393980193],[-0.20038149119524168,4.2923340448193015],[-1.054248583828624,4.130041347993332],[-1.7537154728832645,3.9640187986321784],[-2.2960216821040977,3.7949216118896762],[-2.67902697663943,3.623417137108748],[-2.9012198095702453,3.450182224098408],[-2.961723287295181,3.275900551916808],[-2.8602986302290945,3.1012599307023248],[-2.5973461151568977,2.9269495872011797],[-2.173903495524005,2.753657444704355],[-1.5916419058975677,2.582067408128632],[-0.8528592667618298,2.4128566649563483],[0.039528784324221584,2.246693012685768],[1.0820003994162777,2.0842322233394484],[2.2704414193095257,1.9261154554316693],[3.6001616102455305,1.7729667236086788],[5.0659131741220245,1.6253904359479865],[6.6619114591545925,1.4839690086357915],[8.381857789254436,1.3492605674363958],[10.21896432202541,1.2217967450247778],[12.165980837276834,1.102080582875313],[14.215223350330179,0.9905845459868972],[16.358604437196348,0.8877486582794322],[18.58766515194309,0.7939787660204534],[20.893608410290287,0.7096449361353171],[23.26733370768257,0.6350799957221163],[25.699473034822983,0.5705782185351836],[28.18042784892613,0.5163941636210154],[30.700406954781126,0.4727416706900189],[33.24946514612614,0.4397930161888647],[35.817542454833884,0.41767823340406107],[38.39450385300971,0.4064845992799761],[40.970179251316814,0.4062562899766127]];

type EggZone = 'bbb' | 'gia' | 'outside';

interface EggViewProps {
  molecules: Molecule[];
  selectedMolIdx?: number | null;
  setSelectedMolIdx?: (idx: number | null) => void;
  hoveredMolIdx?: number | null;
  fdaData?: FDADrug[];
}

interface HoverTooltip {
  idx: number;
  x: number;
  y: number;
  zone: EggZone;
}

const ZONE_META: Record<EggZone, { label: string; short: string; dot: string; stroke: string }> = {
  bbb: {
    label: 'BBB Penetrant',
    short: 'BBB',
    dot: 'rgba(229, 185, 111, 0.94)',
    stroke: '#E5B96F',
  },
  gia: {
    label: 'GI Absorbed',
    short: 'GI',
    dot: 'rgba(232, 230, 227, 0.90)',
    stroke: 'rgba(255, 255, 255, 0.45)',
  },
  outside: {
    label: 'Outside',
    short: 'Outside',
    dot: 'rgba(156, 152, 147, 0.48)',
    stroke: 'rgba(156, 152, 147, 0.55)',
  },
};

function classifyZone(tpsa: number, wlogp: number): EggZone {
  if (pointInPolygonSimple(tpsa, wlogp, BBB_COORDS)) return 'bbb';
  if (pointInPolygonSimple(tpsa, wlogp, GIA_COORDS)) return 'gia';
  return 'outside';
}

function EggView({ molecules, selectedMolIdx, setSelectedMolIdx, hoveredMolIdx, fdaData }: EggViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const molPositionsRef = useRef<{ x: number; y: number; idx: number; zone: EggZone }[]>([]);
  const containerRef = useRef<HTMLDivElement>(null);
  const [showExplainer, setShowExplainer] = useState(false);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number } | null>(null);
  const [zoneFilter, setZoneFilter] = useState<EggZone | null>(null);
  const [localHoverIdx, setLocalHoverIdx] = useState<number | null>(null);
  const [tooltip, setTooltip] = useState<HoverTooltip | null>(null);

  const [zoom, setZoom] = useState(1);
  const [panX, setPanX] = useState(0);
  const [panY, setPanY] = useState(0);
  const isDragging = useRef(false);
  const didDrag = useRef(false);
  const lastMouse = useRef({ x: 0, y: 0 });
  const isZoomed = zoom !== 1 || panX !== 0 || panY !== 0;

  const activeHoverIdx = localHoverIdx ?? hoveredMolIdx ?? null;

  const resetView = useCallback(() => {
    setZoom(1);
    setPanX(0);
    setPanY(0);
  }, []);

  const stepZoom = useCallback((factor: number) => {
    setZoom((z) => {
      const next = Math.min(20, Math.max(0.5, z * factor));
      if (Math.abs(next - 1) < 0.02) {
        setPanX(0);
        setPanY(0);
        return 1;
      }
      return next;
    });
  }, []);

  const grouped = useMemo(() => {
    const out: Record<EggZone, { mol: Molecule; idx: number }[]> = {
      bbb: [],
      gia: [],
      outside: [],
    };
    molecules.forEach((mol, idx) => {
      const tpsa = mol.props.TPSA_SP ?? mol.props.TPSA;
      const zone = classifyZone(tpsa, mol.props.LogP);
      out[zone].push({ mol, idx });
    });
    return out;
  }, [molecules]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        const { width, height } = entry.contentRect;
        setContainerSize({ width, height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const drawCanvas = useCallback(() => {
    if (!canvasRef.current || !containerRef.current) return;
    const canvas = canvasRef.current;
    const rect = containerRef.current.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;

    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    canvas.style.width = rect.width + 'px';
    canvas.style.height = rect.height + 'px';

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    const W = rect.width;
    const H = rect.height;
    const isCompact = W < 420;
    const isMedium = W >= 420 && W < 640;

    const padLeft = isCompact ? 38 : isMedium ? 46 : 56;
    const padRight = isCompact ? 14 : 24;
    const padTop = isCompact ? 18 : 28;
    const padBottom = isCompact ? 38 : 54;

    const axisFontSize = isCompact ? 10 : 12;
    const tickFontSize = isCompact ? 9 : 10;
    const labelFontSize = isCompact ? 9 : 11;
    const regionFontSize = isCompact ? 9 : 11;
    const refLineFontSize = isCompact ? 8 : 10;

    const dotRadius = isCompact ? 4.5 : 6;
    const selectedRadius = isCompact ? 8 : 10.5;
    const fdaDotRadius = isCompact ? 2 : 2.5;

    const baseXMin = -5, baseXMax = 160;
    const baseYMin = -3, baseYMax = 8;

    const xRange = (baseXMax - baseXMin) / zoom;
    const yRange = (baseYMax - baseYMin) / zoom;
    const xCenter = (baseXMin + baseXMax) / 2 + panX;
    const yCenter = (baseYMin + baseYMax) / 2 + panY;
    const xMin = xCenter - xRange / 2;
    const xMax = xCenter + xRange / 2;
    const yMin = yCenter - yRange / 2;
    const yMax = yCenter + yRange / 2;

    const plotW = W - padLeft - padRight;
    const plotH = H - padTop - padBottom;

    function toPixel(tpsa: number, wlogp: number): [number, number] {
      const px = padLeft + ((tpsa - xMin) / (xMax - xMin)) * plotW;
      const py = padTop + ((yMax - wlogp) / (yMax - yMin)) * plotH;
      return [px, py];
    }

    const cs = getComputedStyle(document.documentElement);
    const bgColor = cs.getPropertyValue('--bg').trim() || '#141312';
    const gridColor = cs.getPropertyValue('--border-5').trim() || 'rgba(255,255,255,0.06)';
    const labelColor = cs.getPropertyValue('--canvas-label').trim() || '#E8E6E3';
    const sublabelColor = cs.getPropertyValue('--canvas-sublabel').trim() || '#9C9893';
    const accentColor = cs.getPropertyValue('--accent2').trim() || '#5F7367';

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft, padTop, plotW, plotH);
    ctx.clip();

    const xTickStep = niceStep(xRange, isCompact ? 4 : 8);
    const yTickStep = niceStep(yRange, isCompact ? 4 : 8);
    const xTickStart = Math.ceil(xMin / xTickStep) * xTickStep;
    const yTickStart = Math.ceil(yMin / yTickStep) * yTickStep;

    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    for (let x = xTickStart; x <= xMax; x += xTickStep) {
      const [px] = toPixel(x, 0);
      ctx.beginPath(); ctx.moveTo(px, padTop); ctx.lineTo(px, H - padBottom); ctx.stroke();
    }
    for (let y = yTickStart; y <= yMax; y += yTickStep) {
      const [, py] = toPixel(0, y);
      ctx.beginPath(); ctx.moveTo(padLeft, py); ctx.lineTo(W - padRight, py); ctx.stroke();
    }

    // Subtle plot frame
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.strokeRect(padLeft + 0.5, padTop + 0.5, plotW - 1, plotH - 1);

    // GI Absorbed (egg white) polygon
    ctx.save();
    ctx.globalAlpha = zoneFilter && zoneFilter !== 'gia' ? 0.35 : 1;
    ctx.beginPath();
    GIA_COORDS.forEach(([tpsa, wlogp], i) => {
      const [px, py] = toPixel(tpsa, wlogp);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fillStyle = 'rgba(240, 238, 232, 0.065)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(220, 218, 210, 0.36)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();

    // BBB Penetrant (yolk) polygon
    ctx.save();
    ctx.globalAlpha = zoneFilter && zoneFilter !== 'bbb' ? 0.32 : 1;
    ctx.beginPath();
    BBB_COORDS.forEach(([tpsa, wlogp], i) => {
      const [px, py] = toPixel(tpsa, wlogp);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fillStyle = 'rgba(229, 185, 111, 0.11)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(229, 185, 111, 0.52)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();

    // Region watermarks positioned cleanly away from data clusters
    const giaAnchor: [number, number] = [66, -1.15];
    if (giaAnchor[0] > xMin && giaAnchor[0] < xMax && giaAnchor[1] > yMin && giaAnchor[1] < yMax) {
      ctx.font = `500 ${regionFontSize}px Geist, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(232, 230, 227, 0.34)';
      const [gx, gy] = toPixel(giaAnchor[0], giaAnchor[1]);
      ctx.fillText(isCompact ? 'GI Abs.' : 'GI Absorbed', gx, gy);
    }
    const bbbAnchor: [number, number] = [32, 1.35];
    if (bbbAnchor[0] > xMin && bbbAnchor[0] < xMax && bbbAnchor[1] > yMin && bbbAnchor[1] < yMax) {
      ctx.font = `500 ${regionFontSize}px Geist, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(229, 185, 111, 0.55)';
      const [bx, by] = toPixel(bbbAnchor[0], bbbAnchor[1]);
      ctx.fillText(isCompact ? 'BBB' : 'BBB Penetrant', bx, by);
    }

    // Lipinski / Veber reference lines tucked cleanly at the plot edges
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(224, 112, 112, 0.32)';
    ctx.fillStyle = 'rgba(224, 112, 112, 0.65)';
    ctx.font = `500 ${refLineFontSize}px 'Geist Mono', monospace`;
    if (140 >= xMin && 140 <= xMax) {
      const [vx, vy1] = toPixel(140, yMax);
      const [, vy2] = toPixel(140, yMin);
      ctx.beginPath(); ctx.moveTo(vx, vy1); ctx.lineTo(vx, vy2); ctx.stroke();
      ctx.textAlign = 'right';
      ctx.textBaseline = isCompact ? 'bottom' : 'top';
      ctx.fillText('TPSA 140', vx - 5, isCompact ? vy2 - 6 : padTop + 6);
    }
    if (5 >= yMin && 5 <= yMax) {
      const [hx1, hy] = toPixel(xMin, 5);
      const [hx2] = toPixel(xMax, 5);
      ctx.beginPath(); ctx.moveTo(hx1, hy); ctx.lineTo(hx2, hy); ctx.stroke();
      ctx.textAlign = isCompact ? 'left' : 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText('WLogP 5', isCompact ? hx1 + 6 : Math.min(hx2 - 6, W - padRight - 6), hy - 4);
    }
    ctx.setLineDash([]);
    ctx.restore();

    // FDA reference background dots
    if (fdaData && fdaData.length > 0) {
      ctx.fillStyle = 'rgba(148,152,158,0.22)';
      fdaData.forEach((drug) => {
        const tpsa = drug.tpsa_sp ?? drug.tpsa;
        const wlogp = drug.logp;
        if (tpsa < xMin || tpsa > xMax || wlogp < yMin || wlogp > yMax) return;
        const [px, py] = toPixel(tpsa, wlogp);
        ctx.beginPath();
        ctx.arc(px, py, fdaDotRadius, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Crosshair for hovered molecule
    if (activeHoverIdx !== null && molecules[activeHoverIdx]) {
      const hm = molecules[activeHoverIdx];
      const htpsa = hm.props.TPSA_SP ?? hm.props.TPSA;
      const hwlogp = hm.props.LogP;
      if (htpsa >= xMin && htpsa <= xMax && hwlogp >= yMin && hwlogp <= yMax) {
        const [cx, cy] = toPixel(htpsa, hwlogp);
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.beginPath(); ctx.moveTo(cx, padTop); ctx.lineTo(cx, H - padBottom); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(padLeft, cy); ctx.lineTo(W - padRight, cy); ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
    }

    const allDots = molecules.map((om, oi) => {
      const otpsa = om.props.TPSA_SP ?? om.props.TPSA;
      const [ox, oy] = toPixel(otpsa, om.props.LogP);
      return { x: ox, y: oy, oi };
    });

    const labelPositions: { x: number; y: number; w: number; h: number }[] = [];
    const positions: { x: number; y: number; idx: number; zone: EggZone }[] = [];
    const skipLabels = isCompact && molecules.length > 8;

    // Pass 1: draw dots (dim non-matching when zoneFilter is active)
    molecules.forEach((m, molIdx) => {
      const tpsa = m.props.TPSA_SP ?? m.props.TPSA;
      const wlogp = m.props.LogP;
      if (tpsa < xMin - 5 || tpsa > xMax + 5 || wlogp < yMin - 1 || wlogp > yMax + 1) return;

      const [px, py] = toPixel(tpsa, wlogp);
      const zone = classifyZone(tpsa, wlogp);
      const meta = ZONE_META[zone];
      const isSel = selectedMolIdx === molIdx;
      const isHov = activeHoverIdx === molIdx;
      const dimmed = zoneFilter !== null && zoneFilter !== zone && !isSel && !isHov;

      positions.push({ x: px, y: py, idx: molIdx, zone });

      ctx.save();
      ctx.globalAlpha = dimmed ? 0.16 : 1;

      if (isSel || isHov) {
        ctx.beginPath();
        ctx.arc(px, py, selectedRadius + 2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(121, 143, 129, 0.22)';
        ctx.fill();
        ctx.strokeStyle = isSel ? accentColor : 'rgba(255,255,255,0.45)';
        ctx.lineWidth = isSel ? 1.75 : 1.25;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(px, py, isSel || isHov ? dotRadius + 1 : dotRadius, 0, Math.PI * 2);
      ctx.fillStyle = meta.dot;
      ctx.fill();
      ctx.strokeStyle = meta.stroke;
      ctx.lineWidth = 1.25;
      ctx.stroke();
      ctx.restore();
    });

    // Pass 2: draw collision-avoiding labels with subtle halo & leader line
    if (!skipLabels) {
      const posByIdx = new Map(positions.map((p) => [p.idx, p]));
      const zoomBox = { x: W - 118, y: 0, w: 118, h: 48 };
      const labelOrder = molecules
        .map((m, idx) => ({ m, idx }))
        .sort((a, b) => {
          const ap = (a.idx === selectedMolIdx ? 4 : 0) + (a.idx === activeHoverIdx ? 6 : 0) + (a.m.paretoRank === 1 ? 1 : 0);
          const bp = (b.idx === selectedMolIdx ? 4 : 0) + (b.idx === activeHoverIdx ? 6 : 0) + (b.m.paretoRank === 1 ? 1 : 0);
          return bp - ap;
        });

      ctx.font = `500 ${labelFontSize}px Geist, sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';

      for (const { m, idx: molIdx } of labelOrder) {
        const pos = posByIdx.get(molIdx);
        if (!pos) continue;
        const isSel = selectedMolIdx === molIdx;
        const isHov = activeHoverIdx === molIdx;
        const dimmed = zoneFilter !== null && zoneFilter !== pos.zone && !isSel && !isHov;
        if (dimmed) continue;

        const maxLen = isCompact ? 9 : 14;
        const raw = m.name.replace(/_/g, ' ');
        const label = raw.length > maxLen ? raw.slice(0, maxLen - 1) + '\u2026' : raw;
        const tw = ctx.measureText(label).width;
        const th = labelFontSize;
        const off = dotRadius + 6;
        const far = dotRadius + 18;

        const candidates = [
          { x: pos.x - tw / 2, y: pos.y - off, tx: pos.x, ty: pos.y - off + 1 },
          { x: pos.x + off, y: pos.y + th * 0.35, tx: pos.x + off - 2, ty: pos.y },
          { x: pos.x - tw - off, y: pos.y + th * 0.35, tx: pos.x - off + 2, ty: pos.y },
          { x: pos.x - tw / 2, y: pos.y + off + th, tx: pos.x, ty: pos.y + off + 1 },
          { x: pos.x + far, y: pos.y - off, tx: pos.x + far - 2, ty: pos.y - off + th * 0.3 },
          { x: pos.x - tw - far, y: pos.y - off, tx: pos.x - far + 2, ty: pos.y - off + th * 0.3 },
          { x: pos.x + far, y: pos.y + off + th, tx: pos.x + far - 2, ty: pos.y + off + 2 },
          { x: pos.x - tw - far, y: pos.y + off + th, tx: pos.x - far + 2, ty: pos.y + off + 2 },
          { x: pos.x - tw / 2, y: pos.y - far - 4, tx: pos.x, ty: pos.y - far - 2 },
          { x: pos.x - tw / 2, y: pos.y + far + th + 4, tx: pos.x, ty: pos.y + far + 4 },
        ];

        let best = candidates[0];
        let bestScore = Infinity;
        for (const c of candidates) {
          let score = 0;
          if (c.x < padLeft + 3) score += 200;
          if (c.x + tw > W - padRight - 3) score += 200;
          if (c.y - th < padTop + 4) score += 220;
          if (c.y > H - padBottom - 4) score += 220;
          if (c.x < zoomBox.x + zoomBox.w && c.x + tw > zoomBox.x && c.y - th < zoomBox.y + zoomBox.h && c.y > zoomBox.y) {
            score += 90;
          }
          for (const p of labelPositions) {
            if (c.x < p.x + p.w + 6 && c.x + tw > p.x - 6 && c.y - th < p.y + 5 && c.y > p.y - p.h - 5) {
              score += 55;
            }
          }
          for (const d of allDots) {
            if (d.oi === molIdx) continue;
            if (d.x + dotRadius + 2 > c.x && d.x - dotRadius - 2 < c.x + tw && d.y + dotRadius + 2 > c.y - th && d.y - dotRadius - 2 < c.y) {
              score += 12;
            }
          }
          if (Math.hypot(c.tx - pos.x, c.ty - pos.y) > far - 2) score += 1.5;
          if (score < bestScore) { bestScore = score; best = c; }
          if (score === 0) break;
        }

        // Skip heavily overlapping unselected labels so crowded clusters stay readable
        if (!isSel && !isHov && bestScore >= 55 && molecules.length > 10) continue;

        const dist = Math.hypot(best.tx - pos.x, best.ty - pos.y);
        if (dist > off + 4) {
          ctx.beginPath();
          ctx.moveTo(pos.x, pos.y);
          ctx.lineTo(best.tx, best.ty);
          ctx.strokeStyle = 'rgba(255,255,255,0.18)';
          ctx.lineWidth = 0.85;
          ctx.stroke();
        }

        const clampedX = Math.max(padLeft + 2, Math.min(W - padRight - tw - 2, best.x));
        const clampedY = Math.max(padTop + th + 2, Math.min(H - padBottom - 3, best.y));
        labelPositions.push({ x: clampedX, y: clampedY, w: tw, h: th });
        ctx.font = `${isSel || isHov ? 600 : 500} ${labelFontSize}px Geist, sans-serif`;
        ctx.lineWidth = 3.5;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = bgColor;
        ctx.strokeText(label, clampedX, clampedY);
        ctx.fillStyle = labelColor;
        ctx.fillText(label, clampedX, clampedY);
      }
    }

    molPositionsRef.current = positions;
    ctx.restore();

    // Axis labels
    ctx.save();
    ctx.font = `500 ${axisFontSize}px Geist, sans-serif`;
    ctx.fillStyle = sublabelColor;
    ctx.textAlign = 'center';
    ctx.fillText('TPSA (\u00C5\u00B2, incl. S/P)', padLeft + plotW / 2, H - (isCompact ? 4 : 10));
    ctx.save();
    ctx.translate(isCompact ? 11 : 15, padTop + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText('WLogP', 0, 0);
    ctx.restore();
    ctx.restore();

    // Tick labels
    ctx.font = `${tickFontSize}px 'Geist Mono', monospace`;
    ctx.fillStyle = sublabelColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let x = xTickStart; x <= xMax; x += xTickStep) {
      const [px] = toPixel(x, 0);
      if (px >= padLeft - 4 && px <= W - padRight + 4) {
        ctx.fillText(xTickStep >= 1 ? String(Math.round(x)) : x.toFixed(1), px, H - padBottom + 6);
      }
    }
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let y = yTickStart; y <= yMax; y += yTickStep) {
      const [, py] = toPixel(0, y);
      if (py >= padTop - 4 && py <= H - padBottom + 4) {
        ctx.fillText(yTickStep >= 1 ? String(Math.round(y)) : y.toFixed(1), padLeft - 7, py);
      }
    }
  }, [molecules, selectedMolIdx, activeHoverIdx, fdaData, zoom, panX, panY, zoneFilter]);

  useEffect(() => {
    drawCanvas();
  }, [drawCanvas, containerSize]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handler = (e: WheelEvent) => {
      e.preventDefault();
      stepZoom(e.deltaY < 0 ? 1.15 : 1 / 1.15);
    };
    canvas.addEventListener('wheel', handler, { passive: false });
    return () => canvas.removeEventListener('wheel', handler);
  }, [stepZoom]);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    didDrag.current = false;
    if (zoom === 1) return;
    isDragging.current = true;
    lastMouse.current = { x: e.clientX, y: e.clientY };
    e.preventDefault();
  }, [zoom]);

  const getPlotSize = (w: number, h: number) => {
    const isCompact = w < 420;
    const isMedium = w >= 420 && w < 640;
    const padL = isCompact ? 38 : isMedium ? 46 : 56;
    const padR = isCompact ? 14 : 24;
    const padT = isCompact ? 14 : 22;
    const padB = isCompact ? 38 : 54;
    return { plotW: Math.max(100, w - padL - padR), plotH: Math.max(100, h - padT - padB) };
  };

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();

    if (isDragging.current) {
      const dx = e.clientX - lastMouse.current.x;
      const dy = e.clientY - lastMouse.current.y;
      if (Math.hypot(dx, dy) > 2) didDrag.current = true;
      const { plotW, plotH } = getPlotSize(rect.width, rect.height);
      setPanX((px) => px - (dx / plotW) * (165 / zoom));
      setPanY((py) => py + (dy / plotH) * (11 / zoom));
      lastMouse.current = { x: e.clientX, y: e.clientY };
      setTooltip(null);
      return;
    }

    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    let closest: { x: number; y: number; idx: number; zone: EggZone } | null = null;
    let minD = 14;
    for (const p of molPositionsRef.current) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < minD) { minD = d; closest = p; }
    }
    if (closest) {
      setLocalHoverIdx(closest.idx);
      setTooltip({ idx: closest.idx, x: closest.x, y: closest.y, zone: closest.zone });
    } else {
      setLocalHoverIdx(null);
      setTooltip(null);
    }
  }, [zoom]);

  const handleMouseLeave = useCallback(() => {
    isDragging.current = false;
    setLocalHoverIdx(null);
    setTooltip(null);
  }, []);

  const handleMouseUp = useCallback(() => {
    isDragging.current = false;
  }, []);

  const lastTouchDist = useRef(0);
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      lastTouchDist.current = Math.hypot(dx, dy);
    } else if (e.touches.length === 1 && zoom > 1) {
      isDragging.current = true;
      lastMouse.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }
  }, [zoom]);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      e.preventDefault();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (lastTouchDist.current > 0) stepZoom(dist / lastTouchDist.current);
      lastTouchDist.current = dist;
    } else if (e.touches.length === 1 && isDragging.current && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const ddx = e.touches[0].clientX - lastMouse.current.x;
      const ddy = e.touches[0].clientY - lastMouse.current.y;
      setPanX((px) => px - (ddx / Math.max(100, rect.width - 78)) * (165 / zoom));
      setPanY((py) => py + (ddy / Math.max(100, rect.height - 72)) * (11 / zoom));
      lastMouse.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }
  }, [zoom, stepZoom]);

  const handleTouchEnd = useCallback(() => {
    isDragging.current = false;
    lastTouchDist.current = 0;
  }, []);

  const handleCanvasClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!containerRef.current || !setSelectedMolIdx || didDrag.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const hitR = rect.width < 420 ? 15 : 13;
    let hit: { x: number; y: number; idx: number; zone: EggZone } | null = null;
    let minD = hitR;
    for (const p of molPositionsRef.current) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < minD) { minD = d; hit = p; }
    }
    setSelectedMolIdx(hit ? hit.idx : null);
  }, [setSelectedMolIdx]);

  const toggleZone = (z: EggZone) => setZoneFilter((prev) => (prev === z ? null : z));
  const hoverMol = tooltip ? molecules[tooltip.idx] : null;
  const cw = containerSize?.width ?? 760;

  return (
    <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-4 sm:p-5 space-y-4">
      {/* Header + interactive zone filter pills */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-medium text-[var(--text-heading)] tracking-[-0.01em]">BOILED-Egg</h3>
          <p className="text-[12px] text-[var(--text2)] mt-0.5">
            Passive GI absorption and blood-brain barrier permeation (Daina &amp; Zoete, 2016)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            ['bbb', 'BBB', grouped.bbb.length, 'bg-[var(--yellow)]'],
            ['gia', 'GI absorbed', grouped.gia.length, 'bg-text/70'],
            ['outside', 'Outside', grouped.outside.length, 'bg-text2/50'],
          ] as const).map(([key, label, count, dotClass]) => {
            const active = zoneFilter === key;
            const muted = zoneFilter !== null && !active;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => toggleZone(key)}
                className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11px] font-medium border transition-all whitespace-nowrap ${
                  active
                    ? 'bg-[var(--surface2)] border-[var(--border-20)] text-[var(--text-heading)]'
                    : 'bg-[var(--bg)] border-[var(--border-5)] text-[var(--text2)] hover:border-[var(--border-10)] hover:text-[var(--text)]'
                } ${muted ? 'opacity-50' : ''}`}
                title={active ? `Show all zones` : `Focus ${label} compounds`}
              >
                <span className={`w-2 h-2 rounded-full ${dotClass}`} />
                <span>{label}</span>
                <span className="font-mono tabular-nums text-[10px] opacity-80">{count}</span>
              </button>
            );
          })}
          {fdaData && fdaData.length > 0 && (
            <span className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11px] text-[var(--text2)] border border-[var(--border-5)] bg-[var(--bg)]">
              <span className="w-1.5 h-1.5 rounded-full bg-text2/50" />
              <span>FDA</span>
              <span className="font-mono tabular-nums text-[10px]">{fdaData.length}</span>
            </span>
          )}
        </div>
      </div>

      {/* Canvas stage */}
      <div
        ref={containerRef}
        className="w-full aspect-[4/3] sm:aspect-[16/10] md:aspect-[16/9] min-h-[260px] max-h-[560px] relative rounded-lg overflow-hidden bg-[var(--bg)] border border-[var(--border-5)]"
      >
        <canvas
          ref={canvasRef}
          className="block w-full h-full"
          style={{ cursor: localHoverIdx !== null ? 'pointer' : zoom > 1 ? 'grab' : 'default', touchAction: 'none' }}
          onClick={handleCanvasClick}
          onDoubleClick={resetView}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseLeave}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        />

        {/* Floating frosted hover tooltip */}
        {tooltip && hoverMol && (() => {
          const ch = containerSize?.height ?? 420;
          const left = Math.max(8, Math.min(Math.max(8, cw - 186), tooltip.x > cw * 0.65 ? tooltip.x - 182 : tooltip.x + 14));
          const top = Math.max(8, Math.min(Math.max(8, ch - 94), tooltip.y < 86 ? tooltip.y + 14 : tooltip.y - 72));
          return (
          <div
            className="pointer-events-none absolute z-20 px-3 py-2 rounded-lg bg-[var(--surface)] surface-popover text-[11px] min-w-[164px]"
            style={{ left, top }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-[var(--text-heading)] truncate max-w-[120px]">
                {hoverMol.name.replace(/_/g, ' ')}
              </span>
              {hoverMol.paretoRank === 1 && (
                <span className="text-[9px] font-medium px-1.5 py-0.5 rounded bg-[var(--status-pass-bg)] text-[var(--status-pass)]">P1</span>
              )}
            </div>
            <div className="mt-1 text-[10px] text-[var(--text2)]">{ZONE_META[tooltip.zone].label}</div>
            <div className="mt-1.5 pt-1.5 border-t border-[var(--border-5)] flex items-center justify-between gap-3 font-mono text-[10px]">
              <span className="text-[var(--text2)]">TPSA <span className="text-[var(--text-heading)]">{(hoverMol.props.TPSA_SP ?? hoverMol.props.TPSA).toFixed(1)}</span></span>
              <span className="text-[var(--text2)]">WLogP <span className="text-[var(--text-heading)]">{hoverMol.props.LogP.toFixed(2)}</span></span>
            </div>
          </div>
          );
        })()}

        {/* Apple-Maps-style floating zoom control */}
        <div className="absolute top-3 right-3 z-10 inline-flex items-center p-0.5 rounded-lg bg-surface/95 backdrop-blur-md surface-popover">
          {isZoomed && (
            <button
              type="button"
              onClick={resetView}
              title="Reset zoom"
              aria-label="Reset zoom"
              className="w-7 h-7 inline-flex items-center justify-center rounded-md text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors"
            >
              <RotateCcw size={12} />
            </button>
          )}
          <button
            type="button"
            onClick={() => stepZoom(1 / 1.35)}
            disabled={zoom <= 0.5}
            title="Zoom out"
            aria-label="Zoom out"
            className="w-7 h-7 inline-flex items-center justify-center rounded-md text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] disabled:opacity-35 transition-colors"
          >
            <Minus size={13} />
          </button>
          <button
            type="button"
            onClick={() => stepZoom(1.35)}
            title="Zoom in"
            aria-label="Zoom in"
            className="w-7 h-7 inline-flex items-center justify-center rounded-md text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors"
          >
            <Plus size={13} />
          </button>
        </div>
      </div>

      {/* Interactive 3-zone compound breakdown */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        {([
          ['bbb', 'BBB Penetrant'],
          ['gia', 'GI Absorbed'],
          ['outside', 'Outside'],
        ] as const).map(([zone, title]) => {
          const items = grouped[zone];
          const isFocused = zoneFilter === zone;
          return (
            <div
              key={zone}
              className={`rounded-lg border p-3 transition-colors ${
                isFocused
                  ? 'border-[var(--border-20)] bg-surface2/40'
                  : 'border-[var(--border-5)] bg-bg/60'
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-medium text-[var(--text-heading)]">{title}</span>
                <span className="font-mono text-[10px] text-[var(--text2)]">{items.length}</span>
              </div>
              {items.length === 0 ? (
                <p className="text-[11px] text-text2/60">None</p>
              ) : (
                <div className="flex flex-wrap gap-1 max-h-[140px] overflow-y-auto custom-scrollbar">
                  {items.map(({ mol, idx }) => {
                    const isSel = selectedMolIdx === idx;
                    return (
                      <button
                        key={`${mol.smiles}-${idx}`}
                        type="button"
                        title={mol.name.replace(/_/g, ' ')}
                        onClick={() => setSelectedMolIdx?.(isSel ? null : idx)}
                        onMouseEnter={() => setLocalHoverIdx(idx)}
                        onMouseLeave={() => setLocalHoverIdx(null)}
                        className={`h-6 px-2 rounded-md text-[11px] border transition-colors truncate max-w-[140px] ${
                          isSel
                            ? 'bg-[var(--surface2)] border-[var(--border-20)] text-[var(--text-heading)] font-medium'
                            : 'bg-[var(--surface)] border-[var(--border-5)] text-[var(--text2)] hover:text-[var(--text-heading)] hover:border-[var(--border-10)]'
                        }`}
                      >
                        {mol.name.replace(/_/g, ' ')}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Collapsible model notes */}
      <div>
        <button
          type="button"
          onClick={() => setShowExplainer((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] text-[var(--text2)] hover:text-[var(--text-heading)] transition-colors"
        >
          <ChevronRight size={13} className={`transition-transform duration-150 ${showExplainer ? 'rotate-90' : ''}`} />
          <span>Model notes</span>
        </button>
        {showExplainer && (
          <p className="mt-2 text-[11px] text-[var(--text2)] leading-relaxed pl-4 max-w-3xl">
            BOILED-Egg plots WLogP (Wildman-Crippen LogP) against sulfur/phosphorus-aware TPSA (Ertl 2000) to classify passive human intestinal absorption (white ellipse) and blood-brain barrier permeation (yellow yolk). Scroll or use + / − to zoom dense clusters; drag to pan when zoomed, or double-click to reset.
          </p>
        )}
      </div>
    </div>
  );
}

/** Compute a "nice" tick step for n desired ticks over a range */
function niceStep(range: number, targetTicks: number): number {
  const rough = range / targetTicks;
  const pow = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / pow;
  let nice: number;
  if (norm < 1.5) nice = 1;
  else if (norm < 3) nice = 2;
  else if (norm < 7) nice = 5;
  else nice = 10;
  return nice * pow;
}

/** Simple point-in-polygon (for legend counts, outside render loop) */
function pointInPolygonSimple(tpsa: number, wlogp: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const intersect = ((yi > wlogp) !== (yj > wlogp)) && (tpsa < (xj - xi) * (wlogp - yi) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

export default React.memo(EggView);
