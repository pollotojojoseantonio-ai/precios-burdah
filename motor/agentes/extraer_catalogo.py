"""Agente de datos: arma el catálogo real a partir del reporte "Ventas AR" de Mercado Libre y de los costos.

Uso: python3 -I extraer_catalogo.py VENTAS.xlsx costos-privado.json ajustes.json SALIDA.json
No guarda datos de compradores (nombre, DNI, domicilio): sólo SKU, fechas, unidades, precios y cargos.
"""
import sys, json, re, statistics, datetime as dt, collections
import openpyxl

MESES = {m: i + 1 for i, m in enumerate(['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'])}
FIJOS = [(14999.99, 1370), (23999.99, 2860), (32999.99, 4020)]

def fecha(s):
    m = re.match(r'(\d+) de (\w+) de (\d{4}) (\d+):(\d+)', str(s or ''))
    return dt.datetime(int(m[3]), MESES[m[2].lower()], int(m[1]), int(m[4]), int(m[5])) if m else None

def num(x):
    try: return float(x)
    except (TypeError, ValueError): return None

norm = lambda s: re.sub(r'\s+', '', str(s or '').upper())

def cargar_costos(path_c, path_a):
    C = {norm(k): v for k, v in json.load(open(path_c, encoding='utf-8')).items()}
    A = {norm(k): v for k, v in json.load(open(path_a, encoding='utf-8')).items() if not k.startswith('_')}
    def buscar(sku):
        n = norm(sku)
        aj = A.get(n, {})
        if aj.get('costo_de') and norm(aj['costo_de']) in C:
            r = C[norm(aj['costo_de'])]; return r['cost'], r['sheet'] + ' (ajuste: ' + aj.get('motivo', '') + ')', len(r.get('otros') or [])
        if n in C:
            r = C[n]; c = r['cost']
            if aj.get('dividir'): return round(c / aj['dividir'], 2), r['sheet'] + ' (÷' + str(aj['dividir']) + ': ' + aj.get('motivo', '') + ')', len(r.get('otros') or [])
            return c, r['sheet'], len(r.get('otros') or [])
        m = re.match(r'^([A-Z]+)(0*)(\d+)(.*)$', n)
        if m:
            for z in range(5):
                cand = m[1] + '0' * z + m[3].lstrip('0') + m[4]
                if cand != n and cand in C: return C[cand]['cost'], C[cand]['sheet'] + ' (SKU con ceros distintos: ' + cand + ')', 0
        s = re.match(r'^(.+?)[-_]?X(\d{1,3})$', n)
        if s and s[1] in C:
            k = int(s[2]); return round(C[s[1]]['cost'] * k, 2), C[s[1]]['sheet'] + ' (set x%d de %s)' % (k, s[1]), 0
        return None, None, 0
    return buscar

def familia(sku):
    m = re.match(r'^([A-Z]{2,4})', norm(sku))
    return m[1] if m else 'OTROS'

def elasticidad(xs, hasta):
    """Elasticidad precio de la demanda con ventas semanales reales: ln(u) = a + b·ln(precio) + c·semana.
    El término de semana absorbe tendencia e inflación. Sólo semanas con ventas (las semanas sin stock no cuentan)."""
    import math
    sem = collections.defaultdict(lambda: [0.0, 0.0])
    for x in xs:
        if x['tipo'] == 'cancelada' or not x['precio']: continue
        k = (hasta - x['f']).days // 7
        if k > 52: continue
        sem[k][0] += x['u']; sem[k][1] += x['precio'] * x['u']
    pts = [(k, u, pu / u) for k, (u, pu) in sem.items() if u > 0]
    if len(pts) < 10: return None
    precios = [p for _, _, p in pts]
    if max(precios) / min(precios) < 1.08: return None
    X = [(1.0, math.log(p), -k) for k, _, p in pts]; Y = [math.log(u) for _, u, _ in pts]
    A = [[sum(a[i] * a[j] for a in X) for j in range(3)] for i in range(3)]
    B = [sum(a[i] * y for a, y in zip(X, Y)) for i in range(3)]
    try:
        M = [row[:] + [b] for row, b in zip(A, B)]
        for c in range(3):
            piv = max(range(c, 3), key=lambda r: abs(M[r][c]))
            if abs(M[piv][c]) < 1e-12: return None
            M[c], M[piv] = M[piv], M[c]
            for r in range(3):
                if r != c:
                    f = M[r][c] / M[c][c]
                    M[r] = [M[r][i] - f * M[c][i] for i in range(4)]
        beta = [M[i][3] / M[i][i] for i in range(3)]
    except Exception:
        return None
    pred = [sum(b * a for b, a in zip(beta, xx)) for xx in X]
    my = sum(Y) / len(Y)
    sst = sum((y - my) ** 2 for y in Y); sse = sum((y - q) ** 2 for y, q in zip(Y, pred))
    r2 = 1 - sse / sst if sst else 0
    precios.sort()
    return dict(b=round(beta[1], 3), r2=round(r2, 3), n=len(pts), pMin=round(precios[0], 2), pMax=round(precios[-1], 2), pMed=round(precios[len(precios) // 2], 2))

def main(p_ventas, p_costos, p_ajustes, p_out):
    buscar = cargar_costos(p_costos, p_ajustes)
    wb = openpyxl.load_workbook(p_ventas, read_only=True, data_only=True)
    ws = wb.worksheets[0]
    head = None; filas = []
    for r in ws.iter_rows(values_only=True):
        if head is None:
            if r and r[0] == '# de venta': head = [str(x or '').strip() for x in r]
            continue
        filas.append(r)
    ix = lambda name, start=0: head.index(name, start)
    I = dict(id=ix('# de venta'), fecha=ix('Fecha de venta'), estado=ix('Estado'), u=ix('Unidades'), ing=ix('Ingresos por productos (ARS)'),
             cargo=ix('Cargo por venta e impuestos (ARS)'), ienv=ix('Ingresos por envío (ARS)'), cenv=ix('Costos de envío (ARS)'),
             sku=ix('SKU'), pub=ix('# de publicación'), tit=ix('Título de la publicación'), precio=ix('Precio unitario de venta de la publicación (ARS)'),
             forma=ix('Forma de entrega'))
    reg = []
    for r in filas:
        sku = norm(r[I['sku']]) if r[I['sku']] else ''
        f = fecha(r[I['fecha']])
        if not sku or not f: continue
        est = str(r[I['estado']] or '')
        tipo = 'cancelada' if re.search(r'[Cc]ancel', est) else 'devolucion' if re.search(r'Devoluci|reembolso al comprador|reembolso parcial', est) else 'ok'
        reg.append(dict(sku=sku, f=f, tipo=tipo, u=num(r[I['u']]) or 1, ing=num(r[I['ing']]), cargo=num(r[I['cargo']]), ienv=num(r[I['ienv']]) or 0,
                        cenv=num(r[I['cenv']]) or 0, pub=str(r[I['pub']] or '').strip(), tit=str(r[I['tit']] or '').strip(),
                        precio=num(r[I['precio']]), forma=str(r[I['forma']] or '').strip()))
    hasta = max(x['f'] for x in reg)
    d30, d90, d180 = hasta - dt.timedelta(days=30), hasta - dt.timedelta(days=90), hasta - dt.timedelta(days=180)
    meses = []
    y, m = hasta.year, hasta.month
    for _ in range(12):
        meses.append('%04d-%02d' % (y, m)); m -= 1
        if m == 0: y, m = y - 1, 12
    meses.reverse()
    G = collections.defaultdict(list)
    for x in reg: G[x['sku']].append(x)
    coms_glob = []
    out = []
    for sku, xs in G.items():
        ok = [x for x in xs if x['tipo'] != 'cancelada']
        okv = [x for x in ok if x['tipo'] == 'ok']
        tot_u = sum(x['u'] for x in ok)
        if tot_u <= 0: continue
        um = collections.Counter()
        for x in ok: um[x['f'].strftime('%Y-%m')] += x['u']
        u30 = sum(x['u'] for x in ok if x['f'] > d30); u90 = sum(x['u'] for x in ok if x['f'] > d90)
        u90p = sum(x['u'] for x in ok if d180 < x['f'] <= d90)
        ult = max(ok, key=lambda x: x['f'])
        precios30 = [x['precio'] for x in ok if x['f'] > d30 and x['precio']]
        # comisión real: (|cargo| − cargo fijo) / ingresos, en ventas de 1 ítem con cargos ya liquidados
        coms = []
        for x in okv:
            if x['ing'] and x['cargo'] and x['cargo'] < 0 and x['precio']:
                fijo = 0 if x['precio'] >= 33000 else next((v for h, v in FIJOS if x['precio'] <= h), 0)
                c = (-x['cargo'] - fijo * x['u']) / x['ing'] * 100
                if 8 <= c <= 25: coms.append(c)
        coms_glob += coms
        envs = [-(x['ienv'] + x['cenv']) / x['u'] for x in okv if x['precio'] and x['precio'] >= 33000 and x['cenv'] < 0 and 'Flex' not in x['forma']]
        formas = collections.Counter(x['forma'] for x in ok if x['forma'])
        costo, hoja, n_otros = buscar(sku)
        n_ok = len(ok); n_all = len(xs)
        out.append(dict(
            sku=sku, titulo=ult['tit'], publicacion=ult['pub'], familia=familia(sku),
            costo=costo, hoja=hoja, comprasPrevias=n_otros,
            precio=ult['precio'], fechaPrecio=ult['f'].strftime('%d/%m/%Y'),
            precioProm30=round(statistics.mean(precios30), 2) if precios30 else None,
            u30=u30, u90=u90, u90prev=u90p, u365=tot_u,
            bruto365=round(sum((x['precio'] or 0) * x['u'] for x in ok), 2),
            meses=[um.get(k, 0) for k in meses],
            comisionPct=round(statistics.median(coms), 2) if len(coms) >= 3 else None,
            envioAlto=round(statistics.median(envs), 2) if len(envs) >= 2 else None,
            cancelPct=round((n_all - n_ok) / n_all * 100, 2) if n_all else 0,
            devPct=round(sum(1 for x in ok if x['tipo'] == 'devolucion') / n_ok * 100, 2) if n_ok else 0,
            logistica={k.replace('Mercado Envíos ', '').replace('Colecta de Mercado Envíos', 'Colecta'): v for k, v in formas.most_common(3)},
            primera=min(x['f'] for x in xs).strftime('%d/%m/%Y'), ultima=ult['f'].strftime('%d/%m/%Y'),
            elast=elasticidad(xs, hasta)))
    out.sort(key=lambda s: -s['bruto365'])
    meta = dict(fuente='Reporte "Ventas AR" de Mercado Libre', desde=min(x['f'] for x in reg).strftime('%d/%m/%Y'), hasta=hasta.strftime('%d/%m/%Y %H:%M'),
                meses=meses, filas=len(filas), registros=len(reg), skus=len(out), conCosto=sum(1 for s in out if s['costo'] is not None),
                comisionMediana=round(statistics.median(coms_glob), 2) if coms_glob else None,
                costos='Planillas de costos 2024/2025/2026 (compra más reciente, costo neto sin IVA)')
    # serie diaria por SKU (unidades no canceladas) para que el conector de ML siga sumando días nuevos
    diario = collections.defaultdict(lambda: collections.Counter())
    for x in reg:
        if x['tipo'] != 'cancelada': diario[x['sku']][x['f'].strftime('%Y-%m-%d')] += x['u']
    meta['corteExcel'] = hasta.strftime('%Y-%m-%dT%H:%M:00-03:00')
    json.dump(dict(meta=meta, catalogo=out, diario={k: dict(v) for k, v in diario.items()}), open(p_out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print(json.dumps(meta, ensure_ascii=False))

if __name__ == '__main__':
    main(*sys.argv[1:5])
