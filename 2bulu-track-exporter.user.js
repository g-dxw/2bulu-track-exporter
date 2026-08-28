// ==UserScript==
// @name         两步路轨迹数据下载
// @namespace    share-gpx
// @version      1.7.1
// @description  同时获取两步路轨迹点和标注点，导出 GPX、KML、TCX、CSV 或 JSON
// @match        https://www.2bulu.com/track
// @match        https://www.2bulu.com/track/*
// @match        https://www.2bulu.com/share/share_track.htm*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const API_BASE = 'https://www.2bulu.com';

  function isTrackPage(url = location.href) {
    const parsed = new URL(url, location.href);
    if (parsed.pathname === '/share/share_track.htm') return true;

    return parsed.pathname.startsWith('/track/') && (
      parsed.searchParams.has('trackId') ||
      /\/track\/t-(.+)\.htm$/i.test(parsed.pathname)
    );
  }

  function normalizeTrackId(value) {
    let decoded = String(value || '').trim();
    if (!decoded) return '';

    for (let index = 0; index < 4 && decoded.includes('%'); index += 1) {
      try {
        const next = decodeURIComponent(decoded);
        if (next === decoded) break;
        decoded = next;
      } catch (_) {
        break;
      }
    }

    return /[\/=+]/.test(decoded) ? encodeURIComponent(decoded) : decoded;
  }

  function parseTrackInput(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';

    const queryMatch = raw.match(/[?&]trackId=([^&#]+)/i);
    if (queryMatch) return normalizeTrackId(queryMatch[1]);

    const pathMatch = raw.match(/\/track\/t-([^?#]+)\.htm/i);
    if (pathMatch) return normalizeTrackId(pathMatch[1]);

    try {
      const parsed = new URL(raw);
      const queryId = parsed.searchParams.get('trackId');
      if (queryId) return normalizeTrackId(queryId);

      return '';
    } catch (_) {
      return normalizeTrackId(raw);
    }
  }

  function getTrackIdFromPage() {
    return parseTrackInput(location.href);
  }

  function normalizeResponse(data) {
    if (data instanceof ArrayBuffer) {
      data = new TextDecoder('utf-8').decode(new Uint8Array(data));
    } else if (ArrayBuffer.isView(data)) {
      data = new TextDecoder('utf-8').decode(data);
    }

    if (typeof data === 'string') {
      try {
        return JSON.parse(data);
      } catch (_) {
        return data;
      }
    }

    return data;
  }

  function unwrapData(data) {
    const normalized = normalizeResponse(data);
    return normalized && normalized.data !== undefined
      ? normalizeResponse(normalized.data)
      : normalized;
  }

  function getTrackPositions(data) {
    const payload = unwrapData(data);

    if (!payload || !Array.isArray(payload.trackPositions)) {
      throw new Error('轨迹点接口响应中没有 trackPositions 数组');
    }

    return payload.trackPositions;
  }

  function getTrackMarkers(data) {
    const payload = unwrapData(data);

    if (!Array.isArray(payload)) {
      throw new Error('标注点接口响应不是数组');
    }

    return payload;
  }

  async function getPageRequest(timeoutMilliseconds = 10000) {
    const startedAt = Date.now();

    while (Date.now() - startedAt < timeoutMilliseconds) {
      const pageRequest =
        window.request || (typeof request !== 'undefined' ? request : null);
      if (pageRequest && typeof pageRequest.get === 'function') {
        return pageRequest;
      }
      await new Promise(function (resolve) { setTimeout(resolve, 100); });
    }

    throw new Error('页面中的 request.get 尚未加载，请刷新页面后重试');
  }

  async function fetchTrackData(trackId = getTrackIdFromPage()) {
    if (!trackId) {
      throw new Error('没有找到有效的 Track ID');
    }
    const pageRequest = await getPageRequest();

    const params = {
      trackId,
      operationCode: window.operationCode || '',
    };

    const requestOptions = {
      params,
      decrypt: true,
      responseType: 'arraybuffer',
    };

    const [positions, markers] = await Promise.all([
      pageRequest.get(
        API_BASE + '/track/get_track_positions_list.htm',
        requestOptions,
      ),
      pageRequest.get(
        API_BASE + '/track/get_track_marker_list_new.htm',
        requestOptions,
      ),
    ]);

    const trackPositions = getTrackPositions(positions);
    const trackMarkers = getTrackMarkers(markers);
    const mergedData = {
      trackId,
      trackPositions,
      trackMarkers,
      summary: {
        segmentCount: trackPositions.length,
        positionCount: trackPositions.reduce(function (total, segment) {
          return total + (Array.isArray(segment) ? segment.length : 0);
        }, 0),
        markerCount: trackMarkers.length,
      },
    };

    console.log('[两步路] 两个接口请求完成：', mergedData);
    return mergedData;
  }

  function toNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function toIsoTime(value) {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    const date = Number.isFinite(number)
      ? new Date(number < 100000000000 ? number * 1000 : number)
      : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  function normalizeSegments(rawSegments) {
    return rawSegments.map(function (segment) {
      if (!Array.isArray(segment)) return [];

      return segment.map(function (point) {
        const lat = toNumber(point.lat ?? point.latitude);
        const lng = toNumber(point.lng ?? point.lon ?? point.longitude);
        if (lat === null || lng === null) return null;

        return {
          lat,
          lng,
          ele: toNumber(
            point.elev ?? point.ele ?? point.elevation ?? point.altitude,
          ),
          time: toIsoTime(
            point.createTime ?? point.time ?? point.timestamp,
          ),
          speed: toNumber(point.speed),
        };
      }).filter(Boolean);
    }).filter(function (segment) {
      return segment.length > 0;
    });
  }

  function normalizeMarkers(rawMarkers) {
    return rawMarkers.map(function (marker, index) {
      const lat = toNumber(marker.latitude ?? marker.lat);
      const lng = toNumber(
        marker.longitude ?? marker.lng ?? marker.lon,
      );
      if (lat === null || lng === null) return null;

      const mediaUrl =
        marker.commnFileUrl ||
        marker.bigUrl ||
        marker.centerUrl ||
        marker.smallUrl ||
        '';

      return {
        lat,
        lng,
        ele: toNumber(
          marker.elevation ?? marker.elev ?? marker.ele ?? marker.altitude,
        ),
        time: toIsoTime(marker.createTime ?? marker.time),
        speed: toNumber(marker.speed),
        name: String(
          marker.text || marker.name || marker.title || '标注点 ' + (index + 1),
        ).trim(),
        desc: String(
          marker.description || marker.desc || marker.remark || '',
        ).trim(),
        mediaUrl,
        kmlName: String(marker.text || marker.name || marker.title || '').trim(),
        serverId: marker.serverId ?? index,
        posType: marker.posType ?? 0,
        accuracy: toNumber(marker.accuracy) ?? 0,
        rawCreateTime: marker.createTime ?? marker.time ?? '',
        fileId: marker.fileId ?? '',
        fileType: marker.fileType ?? '',
        fileSize: marker.fileSize ?? '',
        matchState: marker.matchState ?? '',
        urls: {
          original: marker.commnFileUrl || '',
          big: marker.bigUrl || '',
          center: marker.centerUrl || '',
          widthCenter: marker.widthCenterUrl || '',
          small: marker.smallUrl || '',
          audio: marker.mp3FileUrl || '',
        },
      };
    }).filter(Boolean);
  }

  function xmlEscape(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function cdata(value) {
    return '<![CDATA[' + String(value ?? '').replace(/\]\]>/g, ']]]]><![CDATA[>') + ']]>';
  }

  function formatNumber(value, digits = 7) {
    return value === null ? '' : Number(value).toFixed(digits);
  }

  function compactNumber(value, fallback = '0') {
    const number = Number(value);
    return Number.isFinite(number) ? String(number) : fallback;
  }

  function kmlFloat(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '0.0';
    let text = number.toFixed(6).replace(/0+$/, '');
    if (text.endsWith('.')) text += '0';
    return text;
  }

  function kmlTime(value) {
    return value ? String(value).replace(/\.\d+Z$/, 'Z') : '';
  }

  function getTrackName(trackId) {
    if (!isTrackPage()) return String(trackId || '两步路轨迹');

    const heading = document.querySelector('h1');
    const candidates = [
      heading && heading.textContent.trim(),
      document.title.replace(/[-_|].*$/, '').trim(),
    ];
    const genericTitles = /^(?:两步路|2bulu|轨迹详情|轨迹信息|两步路轨迹)$/i;
    const source = candidates.find(function (value) {
      return value && !genericTitles.test(value);
    });
    return source || String(trackId || '两步路轨迹');
  }

  function sanitizeFilename(name) {
    return String(name || '两步路轨迹')
      .replace(/[\\/:*?"<>|\r\n\t]+/g, '_')
      .slice(0, 100);
  }

  function getNativeTrackId(requestTrackId) {
    if (/^\d+$/.test(String(requestTrackId || ''))) return String(requestTrackId);
    const pageText = document.body?.innerText || '';
    const match = pageText.match(/(?:轨迹编号|轨迹ID|TrackId)\s*[:：]?\s*(\d{5,})/i);
    return match ? match[1] : '';
  }

  function getMarkerDescription(marker) {
    return [marker.desc, marker.mediaUrl].filter(Boolean).join('\n');
  }

  function formatDuration(seconds) {
    const total = Math.max(0, Math.round(seconds || 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const remainingSeconds = total % 60;
    return [
      hours ? hours + '小时' : '',
      minutes ? minutes + '分' : '',
      remainingSeconds + '秒',
    ].filter(Boolean).join('');
  }

  function statsDescription(stats) {
    return [
      '开始时间: ' + (stats.startTime || '未知'),
      '结束时间: ' + (stats.endTime || '未知'),
      '总耗时: ' + formatDuration(stats.durationSeconds),
      '距离: ' + (stats.distanceMeters / 1000).toFixed(2) + ' km',
      '累计爬升: ' + stats.elevationGainMeters.toFixed(0) + ' m',
      '累计下降: ' + stats.elevationLossMeters.toFixed(0) + ' m',
      '轨迹分段: ' + stats.segmentCount,
      '轨迹点: ' + stats.positionCount,
      '标注点: ' + stats.markerCount,
    ].join('; ');
  }

  function buildGpx(segments, markers, name, stats) {
    const lines = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<gpx version="1.1" creator="2bulu-two-api-merge/1.7.1"',
      ' xmlns="http://www.topografix.com/GPX/1/1"',
      ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
      ' xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">',
      '  <metadata>',
      '    <name>' + xmlEscape(name) + '</name>',
      '    <desc>' + xmlEscape(statsDescription(stats)) + '</desc>',
      '    <time>' + (stats.startTime || new Date().toISOString()) + '</time>',
      '  </metadata>',
    ];

    markers.forEach(function (marker) {
      lines.push(
        '  <wpt lat="' + formatNumber(marker.lat) + '" lon="' + formatNumber(marker.lng) + '">',
      );
      if (marker.ele !== null) lines.push('    <ele>' + formatNumber(marker.ele, 2) + '</ele>');
      if (marker.time) lines.push('    <time>' + marker.time + '</time>');
      lines.push('    <name>' + xmlEscape(marker.name) + '</name>');
      const desc = getMarkerDescription(marker);
      if (desc) lines.push('    <desc>' + xmlEscape(desc) + '</desc>');
      if (marker.mediaUrl) {
        lines.push('    <link href="' + xmlEscape(marker.mediaUrl) + '"><text>媒体文件</text></link>');
      }
      lines.push('  </wpt>');
    });

    lines.push(
      '  <trk>',
      '    <name>' + xmlEscape(name) + '</name>',
      '    <desc>' + xmlEscape(statsDescription(stats)) + '</desc>',
    );
    segments.forEach(function (segment) {
      lines.push('    <trkseg>');
      segment.forEach(function (point) {
        lines.push(
          '      <trkpt lat="' + formatNumber(point.lat) + '" lon="' + formatNumber(point.lng) + '">',
        );
        if (point.ele !== null) lines.push('        <ele>' + formatNumber(point.ele, 2) + '</ele>');
        if (point.time) lines.push('        <time>' + point.time + '</time>');
        lines.push('      </trkpt>');
      });
      lines.push('    </trkseg>');
    });
    lines.push('  </trk>', '</gpx>');
    return lines.join('\n');
  }

  function buildNativeKml(segments, markers, name, stats, trackId) {
    const lines = [
      "<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>",
      '<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">',
      '<Document id="TbuluKmlVersion2">',
      '  <name>' + cdata(name) + '</name>',
      '  <description>' + cdata('') + '</description>',
      '  <snippet>' + cdata('通过"两步路"生成，http://www.2bulu.com') + '</snippet>',
      '  <author>' + cdata('') + '</author>',
      '  <ExtendedData>',
      '    <Data name="TrackId"><value>' + xmlEscape(trackId) + '</value></Data>',
      '    <Data name="OriginTrackId"><value></value></Data>',
      '    <Data name="TrackTypeId"><value></value></Data>',
      '    <Data name="SportTypeId"><value></value></Data>',
      '    <Data name="OperationType"><value></value></Data>',
      '    <Data name="TrackTags"><value></value></Data>',
      '    <Data name="BeginTime"><value>' + (stats.startTime ? new Date(stats.startTime).getTime() : '') + '</value></Data>',
      '    <Data name="EndTime"><value>' + (stats.endTime ? new Date(stats.endTime).getTime() : '') + '</value></Data>',
      '    <Data name="TimeUsed"><value>' + Math.round(stats.durationSeconds * 1000) + '</value></Data>',
      '    <Data name="PauseTime"><value>0</value></Data>',
      '    <Data name="PosStartName"><value></value></Data>',
      '    <Data name="PosEndName"><value></value></Data>',
      '    <Data name="ProductVersion"><value></value></Data>',
      '    <Data name="StartDistrictId"><value>0</value></Data>',
      '    <Data name="EndDistrictId"><value>0</value></Data>',
      '    <Data name="color"><value>eeff0000,eeff0000</value></Data>',
      '    <Data name="CreaterId"><value></value></Data>',
      '    <Data name="CreaterName"><value></value></Data>',
      '    <Data name="CreaterIcon"><value></value></Data>',
      '    <Data name="Distance"><value>' + stats.distanceMeters.toFixed(1) + '</value></Data>',
      '    <Data name="ElevationGain"><value>' + stats.elevationGainMeters.toFixed(2) + '</value></Data>',
      '    <Data name="ElevationLoss"><value>' + stats.elevationLossMeters.toFixed(2) + '</value></Data>',
      '    <Data name="SportAvgSpeed"><value>' + (stats.durationSeconds > 0 ? (stats.distanceMeters / stats.durationSeconds).toFixed(6) : '') + '</value></Data>',
      '  </ExtendedData>',
      '  <Style id="MarkerStylePicture"><IconStyle><scale>1.0</scale><Icon><href>https://maps.google.com/mapfiles/kml/shapes/camera.png</href></Icon></IconStyle></Style>',
      '  <Style id="MarkerStyleAudio"><IconStyle><scale>1.0</scale><Icon><href>https://maps.google.com/mapfiles/kml/shapes/microphone.png</href></Icon></IconStyle></Style>',
      '  <Style id="MarkerStyleVideo"><IconStyle><scale>1.0</scale><Icon><href>https://maps.google.com/mapfiles/kml/shapes/movies.png</href></Icon></IconStyle></Style>',
      '  <Style id="MarkerStyleDefault"><IconStyle><scale>1.0</scale></IconStyle></Style>',
      '  <Folder id="TbuluHisPointFolder">',
      '    <name>标注点</name>',
    ];

    const allPoints = segments.flat();
    if (allPoints.length) {
      const first = allPoints[0];
      const last = allPoints[allPoints.length - 1];
      [
        { id: 'startPoint', name: '起点', point: first },
        { id: 'endPoint', name: '终点', point: last },
      ].forEach(function (entry) {
        lines.push(
          '    <Placemark id="' + entry.id + '">',
          '      <name>' + entry.name + '</name>',
          entry.point.time ? '      <TimeStamp><when>' + kmlTime(entry.point.time) + '</when></TimeStamp>' : '',
          '      <Point>',
          '        <coordinates>' + compactNumber(entry.point.lng) + ',' + compactNumber(entry.point.lat) + ',' + compactNumber(entry.point.ele) + ' </coordinates>',
          '      </Point>',
          '    </Placemark>',
        );
      });
    }

    markers.forEach(function (marker) {
      const fileType = Number(marker.fileType || 0);
      const styleUrl = fileType === 0
        ? '#MarkerStylePicture'
        : fileType === 1
          ? '#MarkerStyleAudio'
          : fileType === 2
            ? '#MarkerStyleVideo'
            : '#MarkerStyleDefault';
      let descriptionHtml = '';
      if (fileType === 0 && marker.mediaUrl) {
        descriptionHtml = '<div><a href="" target="_blank"><img style="height:360px" src="' +
          xmlEscape(marker.mediaUrl) + '" /></a></div>';
      } else if (fileType === 1 && marker.urls.audio) {
        descriptionHtml = '<div><audio controls="controls" src="' + xmlEscape(marker.urls.audio) + '"></audio></div>';
      } else if (fileType === 2 && marker.mediaUrl) {
        descriptionHtml = '<div><video controls="controls" style="max-width:640px" src="' + xmlEscape(marker.mediaUrl) + '"></video></div>';
      }
      if (marker.desc) descriptionHtml += '<div>' + xmlEscape(marker.desc) + '</div>';

      lines.push(
        '    <Placemark id="realPoint">',
        '      <name>' + cdata(marker.kmlName) + '</name>',
        '      <styleUrl>' + styleUrl + '</styleUrl>',
        '      <description>' + cdata(descriptionHtml) + '</description>',
        marker.time ? '      <TimeStamp><when>' + kmlTime(marker.time) + '</when></TimeStamp>' : '',
        '      <Point>',
        '        <coordinates>' + compactNumber(marker.lng) + ',' + compactNumber(marker.lat) + ',' + compactNumber(marker.ele) + ' </coordinates>',
        '      </Point>',
        '      <ExtendedData>',
        '        <Data name="ServerId"><value>' + xmlEscape(marker.serverId) + '</value></Data>',
        '        <Data name="PosType"><value>' + xmlEscape(marker.posType) + '</value></Data>',
        '        <Data name="Speed"><value>' + kmlFloat(marker.speed) + '</value></Data>',
        '        <Data name="Accuracy"><value>' + kmlFloat(marker.accuracy) + '</value></Data>',
        '        <Data name="Time"><value>' + xmlEscape(marker.rawCreateTime) + '</value></Data>',
        '        <Data name="description"><value>' + xmlEscape(marker.desc) + '</value></Data>',
        '        <Data name="FileId"><value>' + xmlEscape(marker.fileId) + '</value></Data>',
        '        <Data name="FileSize"><value>' + xmlEscape(marker.fileSize) + '</value></Data>',
        '        <Data name="FileType"><value>' + xmlEscape(marker.fileType) + '</value></Data>',
        '      </ExtendedData>',
        '    </Placemark>',
      );
    });

    lines.push(
      '  </Folder>',
      '  <Folder id="TbuluLineStringFolder">',
      '    <name>导航线</name>',
    );
    segments.forEach(function (segment, index) {
      let segmentDistance = 0;
      for (let pointIndex = 1; pointIndex < segment.length; pointIndex += 1) {
        segmentDistance += distanceBetween(segment[pointIndex - 1], segment[pointIndex]);
      }
      const coordinates = segment.map(function (point) {
        return compactNumber(point.lng) + ',' + compactNumber(point.lat) + ',' + compactNumber(point.ele);
      }).join(' ');
      lines.push(
        '    <Placemark>',
        '      <name>' + cdata('导航线片段' + (index + 1)) + '</name>',
        '      <description><div>通过"两步路"生成，http://www.2bulu.com</div><div>轨迹点数:' + segment.length + '</div><div>本段里程:' + segmentDistance.toFixed(6) + '米</div></description>',
        '      <LineString>',
        '        <coordinates>' + coordinates + '</coordinates>',
        '      </LineString>',
        '    </Placemark>',
      );
    });
    lines.push('  </Folder>', '</Document>', '</kml>');
    return lines.join('\n');
  }

  function buildRichKml(segments, markers, name, stats) {
    const lines = [
      "<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>",
      '<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">',
      '<Document id="TbuluKmlVersion2">',
      '  <name>' + xmlEscape(name) + '</name>',
      '  <description>' + cdata(statsDescription(stats)) + '</description>',
      '  <Snippet>由两步路轨迹点与标注点接口生成</Snippet>',
      '  <Schema name="TrackPointData" id="trackPointSchema">',
      '    <gx:SimpleArrayField name="speed_mps" type="float"><displayName>速度 (m/s)</displayName></gx:SimpleArrayField>',
      '    <gx:SimpleArrayField name="elevation_m" type="float"><displayName>海拔 (m)</displayName></gx:SimpleArrayField>',
      '    <gx:SimpleArrayField name="elapsed_seconds" type="float"><displayName>累计时间 (秒)</displayName></gx:SimpleArrayField>',
      '    <gx:SimpleArrayField name="distance_meters" type="float"><displayName>累计距离 (m)</displayName></gx:SimpleArrayField>',
      '  </Schema>',
      '  <ExtendedData>',
      '    <Data name="start_time"><value>' + xmlEscape(stats.startTime) + '</value></Data>',
      '    <Data name="end_time"><value>' + xmlEscape(stats.endTime) + '</value></Data>',
      '    <Data name="duration_seconds"><value>' + stats.durationSeconds + '</value></Data>',
      '    <Data name="duration_text"><value>' + xmlEscape(formatDuration(stats.durationSeconds)) + '</value></Data>',
      '    <Data name="distance_meters"><value>' + stats.distanceMeters.toFixed(2) + '</value></Data>',
      '    <Data name="elevation_gain_meters"><value>' + stats.elevationGainMeters.toFixed(2) + '</value></Data>',
      '    <Data name="elevation_loss_meters"><value>' + stats.elevationLossMeters.toFixed(2) + '</value></Data>',
      '    <Data name="segment_count"><value>' + stats.segmentCount + '</value></Data>',
      '    <Data name="position_count"><value>' + stats.positionCount + '</value></Data>',
      '    <Data name="marker_count"><value>' + stats.markerCount + '</value></Data>',
      '  </ExtendedData>',
      '  <Style id="track"><LineStyle><color>ff1677ff</color><width>4</width></LineStyle></Style>',
      '  <Style id="timedTrack"><LineStyle><color>ff00a5ff</color><width>5</width></LineStyle></Style>',
      '  <Style id="start"><IconStyle><color>ff00aa00</color><scale>1.2</scale></IconStyle><LabelStyle><color>ff00aa00</color></LabelStyle></Style>',
      '  <Style id="end"><IconStyle><color>ff0000dd</color><scale>1.2</scale></IconStyle><LabelStyle><color>ff0000dd</color></LabelStyle></Style>',
      '  <Style id="MarkerStylePicture"><IconStyle><scale>1.0</scale><Icon><href>https://maps.google.com/mapfiles/kml/shapes/camera.png</href></Icon></IconStyle></Style>',
      '  <Style id="MarkerStyleAudio"><IconStyle><scale>1.0</scale><Icon><href>https://maps.google.com/mapfiles/kml/shapes/microphone.png</href></Icon></IconStyle></Style>',
      '  <Style id="MarkerStyleVideo"><IconStyle><scale>1.0</scale><Icon><href>https://maps.google.com/mapfiles/kml/shapes/movies.png</href></Icon></IconStyle></Style>',
      '  <Style id="MarkerStyleDefault"><IconStyle><color>ff00a5ff</color><scale>1.0</scale></IconStyle></Style>',
    ];

    const allPoints = segments.flat();
    if (allPoints.length) {
      const endpoints = [
        { point: allPoints[0], name: '起点', style: '#start' },
        { point: allPoints[allPoints.length - 1], name: '终点', style: '#end' },
      ];
      lines.push('  <Folder><name>起点和终点</name>');
      endpoints.forEach(function (entry) {
        const point = entry.point;
        lines.push(
          '    <Placemark>',
          '      <name>' + entry.name + '</name>',
          '      <styleUrl>' + entry.style + '</styleUrl>',
          point.time ? '      <TimeStamp><when>' + point.time + '</when></TimeStamp>' : '',
          '      <description>' + cdata([
            '时间: ' + (point.time || '未知'),
            '海拔: ' + (point.ele === null ? '未知' : point.ele.toFixed(2) + ' m'),
            '速度: ' + (point.speed === null ? '未知' : point.speed + ' m/s'),
          ].join('<br>')) + '</description>',
          '      <Point><altitudeMode>absolute</altitudeMode><coordinates>' +
            formatNumber(point.lng) + ',' + formatNumber(point.lat) + ',' + formatNumber(point.ele ?? 0, 2) +
            '</coordinates></Point>',
          '    </Placemark>',
        );
      });
      lines.push('  </Folder>');
    }

    lines.push('  <Folder id="TbuluHisPointFolder"><name>标注点</name>');
    markers.forEach(function (marker) {
      const fileType = Number(marker.fileType || 0);
      const styleUrl = fileType === 0
        ? '#MarkerStylePicture'
        : fileType === 1
          ? '#MarkerStyleAudio'
          : fileType === 2
            ? '#MarkerStyleVideo'
            : '#MarkerStyleDefault';
      let descriptionHtml = '';
      if (fileType === 0 && marker.mediaUrl) {
        descriptionHtml = '<div><a href="" target="_blank"><img style="height:360px" src="' +
          xmlEscape(marker.mediaUrl) + '" /></a></div>';
      } else if (fileType === 1 && marker.urls.audio) {
        descriptionHtml = '<div><audio controls="controls" src="' +
          xmlEscape(marker.urls.audio) + '"></audio></div>';
      } else if (fileType === 2 && marker.mediaUrl) {
        descriptionHtml = '<div><video controls="controls" style="max-width:640px" src="' +
          xmlEscape(marker.mediaUrl) + '"></video></div>';
      }
      if (marker.desc) {
        descriptionHtml += '<div>' + xmlEscape(marker.desc) + '</div>';
      }
      lines.push(
        '    <Placemark id="realPoint">',
        '      <name>' + cdata(marker.kmlName) + '</name>',
        '      <styleUrl>' + styleUrl + '</styleUrl>',
        '      <description>' + cdata(descriptionHtml) + '</description>',
        marker.time ? '      <TimeStamp><when>' + kmlTime(marker.time) + '</when></TimeStamp>' : '',
        '      <Point>',
        '        <coordinates>' + compactNumber(marker.lng) + ',' + compactNumber(marker.lat) + ',' + compactNumber(marker.ele) + ' </coordinates>',
        '      </Point>',
        '      <ExtendedData>',
        '        <Data name="ServerId"><value>' + xmlEscape(marker.serverId) + '</value></Data>',
        '        <Data name="PosType"><value>' + xmlEscape(marker.posType) + '</value></Data>',
        '        <Data name="Speed"><value>' + kmlFloat(marker.speed) + '</value></Data>',
        '        <Data name="Accuracy"><value>' + kmlFloat(marker.accuracy) + '</value></Data>',
        '        <Data name="Time"><value>' + xmlEscape(marker.rawCreateTime) + '</value></Data>',
        '        <Data name="description"><value>' + xmlEscape(marker.desc) + '</value></Data>',
        '        <Data name="FileId"><value>' + xmlEscape(marker.fileId) + '</value></Data>',
        '        <Data name="FileSize"><value>' + xmlEscape(marker.fileSize) + '</value></Data>',
        '        <Data name="FileType"><value>' + xmlEscape(marker.fileType) + '</value></Data>',
        '      </ExtendedData>',
        '    </Placemark>',
      );
    });

    lines.push('  </Folder>', '  <Folder><name>轨迹线（通用兼容）</name>');
    segments.forEach(function (segment, index) {
      const segmentStart = segment.find(function (point) { return point.time; });
      const segmentEnd = segment.slice().reverse().find(function (point) { return point.time; });
      let segmentDistance = 0;
      for (let pointIndex = 1; pointIndex < segment.length; pointIndex += 1) {
        segmentDistance += distanceBetween(segment[pointIndex - 1], segment[pointIndex]);
      }
      const coordinates = segment.map(function (point) {
        return formatNumber(point.lng) + ',' + formatNumber(point.lat) + ',' + formatNumber(point.ele ?? 0, 2);
      }).join(' ');
      lines.push(
        '    <Placemark>',
        '      <name>' + xmlEscape(name + (segments.length > 1 ? ' - 第' + (index + 1) + '段' : '')) + '</name>',
        '      <styleUrl>#track</styleUrl>',
        '      <description>' + cdata([
          '轨迹点: ' + segment.length,
          '本段距离: ' + (segmentDistance / 1000).toFixed(3) + ' km',
          '开始时间: ' + (segmentStart?.time || '未知'),
          '结束时间: ' + (segmentEnd?.time || '未知'),
        ].join('<br>')) + '</description>',
        segmentStart && segmentEnd
          ? '      <TimeSpan><begin>' + segmentStart.time + '</begin><end>' + segmentEnd.time + '</end></TimeSpan>'
          : '',
        '      <LineString><tessellate>1</tessellate><altitudeMode>absolute</altitudeMode><coordinates>' + coordinates + '</coordinates></LineString>',
        '    </Placemark>',
      );
    });

    lines.push('  </Folder>', '  <Folder><name>带时间轨迹（可播放）</name>');
    let cumulativeDistance = 0;
    const startMilliseconds = stats.startTime ? new Date(stats.startTime).getTime() : null;
    segments.forEach(function (segment, segmentIndex) {
      const timedPoints = [];
      segment.forEach(function (point, pointIndex) {
        if (pointIndex > 0) {
          cumulativeDistance += distanceBetween(segment[pointIndex - 1], point);
        }
        if (point.time) {
          timedPoints.push({
            ...point,
            elapsedSeconds: startMilliseconds === null
              ? 0
              : Math.max(0, (new Date(point.time).getTime() - startMilliseconds) / 1000),
            cumulativeDistance,
          });
        }
      });
      if (!timedPoints.length) return;

      lines.push(
        '    <Placemark>',
        '      <name>' + xmlEscape(name + ' - 时序段 ' + (segmentIndex + 1)) + '</name>',
        '      <styleUrl>#timedTrack</styleUrl>',
        '      <gx:Track>',
        '        <altitudeMode>absolute</altitudeMode>',
      );
      timedPoints.forEach(function (point) {
        lines.push('        <when>' + point.time + '</when>');
      });
      timedPoints.forEach(function (point) {
        lines.push('        <gx:coord>' + point.lng + ' ' + point.lat + ' ' + (point.ele ?? 0) + '</gx:coord>');
      });
      lines.push(
        '        <ExtendedData>',
        '          <SchemaData schemaUrl="#trackPointSchema">',
      );
      [
        ['speed_mps', function (point) { return point.speed ?? ''; }],
        ['elevation_m', function (point) { return point.ele ?? ''; }],
        ['elapsed_seconds', function (point) { return point.elapsedSeconds; }],
        ['distance_meters', function (point) { return point.cumulativeDistance.toFixed(2); }],
      ].forEach(function (field) {
        lines.push('            <gx:SimpleArrayData name="' + field[0] + '">');
        timedPoints.forEach(function (point) {
          lines.push('              <gx:value>' + xmlEscape(field[1](point)) + '</gx:value>');
        });
        lines.push('            </gx:SimpleArrayData>');
      });
      lines.push(
        '          </SchemaData>',
        '        </ExtendedData>',
        '      </gx:Track>',
        '    </Placemark>',
      );
    });
    lines.push('  </Folder>', '</Document>', '</kml>');
    return lines.join('\n');
  }

  function distanceBetween(a, b) {
    const radius = 6371008.8;
    const radians = function (degrees) { return degrees * Math.PI / 180; };
    const lat = radians(b.lat - a.lat);
    const lng = radians(b.lng - a.lng);
    const value = Math.sin(lat / 2) ** 2 +
      Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) *
      Math.sin(lng / 2) ** 2;
    return 2 * radius * Math.asin(Math.sqrt(value));
  }

  function calculateStats(segments, markers) {
    const points = segments.flat();
    const firstTimedPoint = points.find(function (point) { return point.time; });
    const lastTimedPoint = points.slice().reverse().find(function (point) { return point.time; });
    let distanceMeters = 0;
    let elevationGainMeters = 0;
    let elevationLossMeters = 0;

    segments.forEach(function (segment) {
      for (let index = 1; index < segment.length; index += 1) {
        const previous = segment[index - 1];
        const current = segment[index];
        distanceMeters += distanceBetween(previous, current);
        if (previous.ele !== null && current.ele !== null) {
          const difference = current.ele - previous.ele;
          if (difference > 0) elevationGainMeters += difference;
          if (difference < 0) elevationLossMeters += Math.abs(difference);
        }
      }
    });

    const startTime = firstTimedPoint?.time || null;
    const endTime = lastTimedPoint?.time || null;
    const durationSeconds = startTime && endTime
      ? Math.max(0, (new Date(endTime) - new Date(startTime)) / 1000)
      : 0;

    return {
      startTime,
      endTime,
      durationSeconds,
      distanceMeters,
      elevationGainMeters,
      elevationLossMeters,
      segmentCount: segments.length,
      positionCount: points.length,
      markerCount: markers.length,
    };
  }

  function buildTcx(segments, markers, name, stats) {
    const points = segments.flat();
    const startTime = stats.startTime || points[0]?.time || new Date().toISOString();

    const lines = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">',
      '  <Courses><Course>',
      '    <Name>' + xmlEscape(name) + '</Name>',
      '    <Lap StartTime="' + startTime + '">',
      '      <TotalTimeSeconds>' + stats.durationSeconds + '</TotalTimeSeconds>',
      '      <DistanceMeters>' + stats.distanceMeters.toFixed(2) + '</DistanceMeters>',
      '      <Intensity>Active</Intensity>',
      '    </Lap>',
    ];

    let accumulatedDistance = 0;
    segments.forEach(function (segment) {
      lines.push('    <Track>');
      segment.forEach(function (point, index) {
        if (index > 0) accumulatedDistance += distanceBetween(segment[index - 1], point);
        lines.push(
          '      <Trackpoint>',
          '        <Time>' + (point.time || startTime) + '</Time>',
          '        <Position><LatitudeDegrees>' + point.lat + '</LatitudeDegrees><LongitudeDegrees>' + point.lng + '</LongitudeDegrees></Position>',
        );
        if (point.ele !== null) lines.push('        <AltitudeMeters>' + point.ele.toFixed(2) + '</AltitudeMeters>');
        lines.push(
          '        <DistanceMeters>' + accumulatedDistance.toFixed(2) + '</DistanceMeters>',
          '      </Trackpoint>',
        );
      });
      lines.push('    </Track>');
    });

    markers.forEach(function (marker) {
      lines.push(
        '    <CoursePoint>',
        '      <Name>' + xmlEscape(marker.name) + '</Name>',
        '      <Time>' + (marker.time || startTime) + '</Time>',
        '      <Position><LatitudeDegrees>' + marker.lat + '</LatitudeDegrees><LongitudeDegrees>' + marker.lng + '</LongitudeDegrees></Position>',
        '      <PointType>Generic</PointType>',
        '      <Notes>' + xmlEscape(getMarkerDescription(marker)) + '</Notes>',
        '    </CoursePoint>',
      );
    });

    lines.push('  </Course></Courses>', '</TrainingCenterDatabase>');
    return lines.join('\n');
  }

  function csvValue(value) {
    const text = String(value ?? '');
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }

  function buildCsv(segments, markers, stats) {
    const lines = [
      ['type', 'segment', 'index', 'time', 'elapsed_seconds', 'cumulative_distance_m', 'latitude', 'longitude', 'elevation', 'speed', 'name', 'description', 'media_url'].join(','),
    ];

    let cumulativeDistance = 0;
    const startMilliseconds = stats.startTime ? new Date(stats.startTime).getTime() : null;
    segments.forEach(function (segment, segmentIndex) {
      segment.forEach(function (point, pointIndex) {
        if (pointIndex > 0) {
          cumulativeDistance += distanceBetween(segment[pointIndex - 1], point);
        }
        const elapsedSeconds = point.time && startMilliseconds !== null
          ? Math.max(0, (new Date(point.time).getTime() - startMilliseconds) / 1000)
          : '';
        lines.push([
          'TRACK', segmentIndex + 1, pointIndex + 1, point.time || '', elapsedSeconds,
          cumulativeDistance.toFixed(2),
          point.lat, point.lng, point.ele ?? '', point.speed ?? '', '', '', '',
        ].map(csvValue).join(','));
      });
    });

    markers.forEach(function (marker, index) {
      lines.push([
        'WAYPOINT', '', index + 1, marker.time || '', '', '', marker.lat, marker.lng,
        marker.ele ?? '', marker.speed ?? '', marker.name, marker.desc, marker.mediaUrl,
      ].map(csvValue).join(','));
    });
    return '\uFEFF' + lines.join('\n');
  }

  function downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType + ';charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  async function exportTrack(format = 'gpx', trackId) {
    const data = await fetchTrackData(trackId || getTrackIdFromPage());
    const name = getTrackName(data.trackId);
    const filename = sanitizeFilename(name);
    const segments = normalizeSegments(data.trackPositions);
    const markers = normalizeMarkers(data.trackMarkers);
    if (!segments.length) throw new Error('没有可导出的有效轨迹点');
    const stats = calculateStats(segments, markers);
    data.summary = stats;

    const formats = {
      gpx: {
        content: function () { return buildGpx(segments, markers, name, stats); },
        mime: 'application/gpx+xml',
      },
      kml: {
        content: function () { return buildNativeKml(segments, markers, name, stats, getNativeTrackId(data.trackId)); },
        mime: 'application/vnd.google-earth.kml+xml',
        extension: 'kml',
      },
      'kml-rich': {
        content: function () { return buildRichKml(segments, markers, name, stats); },
        mime: 'application/vnd.google-earth.kml+xml',
        extension: 'kml',
      },
      tcx: {
        content: function () { return buildTcx(segments, markers, name, stats); },
        mime: 'application/vnd.garmin.tcx+xml',
      },
      csv: {
        content: function () { return buildCsv(segments, markers, stats); },
        mime: 'text/csv',
      },
      json: {
        content: function () { return JSON.stringify(data, null, 2); },
        mime: 'application/json',
      },
    };

    const selected = formats[String(format).toLowerCase()];
    if (!selected) throw new Error('不支持的导出格式：' + format);
    downloadFile(
      selected.content(),
      filename + '.' + (selected.extension || format),
      selected.mime,
    );
    console.log('[两步路] ' + format.toUpperCase() + ' 导出完成：', {
      name,
      ...stats,
    });
    return data;
  }

  // 控制台也可以直接执行：await fetch2buluTrackData()
  window.fetch2buluTrackData = fetchTrackData;
  window.export2buluTrack = exportTrack;
  window.download2buluTrackData = function (trackId) {
    return exportTrack('json', trackId);
  };

  const manualInputMode = !isTrackPage();
  const panel = document.createElement('div');
  panel.id = 'bulu-track-export-panel';
  panel.style.cssText = [
    'position:fixed',
    'right:20px',
    'top:20px',
    'z-index:99999',
    'width:' + (manualInputMode ? '380px' : '300px'),
    'max-width:calc(100vw - 16px)',
    'border:1px solid #d9d9d9',
    'border-radius:6px',
    'background:#fff',
    'box-shadow:0 2px 8px rgba(0,0,0,.2)',
    'font-family:Arial,"Microsoft YaHei",sans-serif',
    'overflow:hidden',
  ].join(';');

  const panelHeader = document.createElement('div');
  panelHeader.id = 'bulu-track-export-header';
  panelHeader.style.cssText = [
    'height:38px',
    'display:flex',
    'align-items:center',
    'justify-content:space-between',
    'padding:0 8px 0 12px',
    'background:#f5f5f5',
    'border-bottom:1px solid #e8e8e8',
    'cursor:move',
    'user-select:none',
    'touch-action:none',
  ].join(';');

  const panelTitle = document.createElement('span');
  panelTitle.textContent = manualInputMode ? '按 Track ID 导出轨迹' : '两步路轨迹导出';
  panelTitle.style.cssText = 'font-size:14px;font-weight:600;color:#222;';

  const closeButton = document.createElement('button');
  closeButton.id = 'bulu-track-export-close';
  closeButton.type = 'button';
  closeButton.textContent = '×';
  closeButton.title = '关闭';
  closeButton.style.cssText = [
    'width:28px',
    'height:28px',
    'padding:0',
    'border:0',
    'background:transparent',
    'color:#666',
    'font-size:22px',
    'line-height:28px',
    'cursor:pointer',
  ].join(';');

  closeButton.addEventListener('click', function () {
    panel.remove();
  });

  const panelContent = document.createElement('div');
  panelContent.style.cssText = [
    'display:flex',
    'flex-direction:column',
    'gap:8px',
    'padding:12px',
  ].join(';');

  const trackInput = document.createElement('input');
  trackInput.type = 'text';
  trackInput.placeholder = '输入 Track ID 或粘贴两步路轨迹 URL';
  trackInput.title = '支持数字 ID、加密 ID、详情页 URL 和分享页 URL';
  trackInput.autocomplete = 'off';
  trackInput.style.cssText = [
    'display:' + (manualInputMode ? 'block' : 'none'),
    'box-sizing:border-box',
    'width:100%',
    'height:36px',
    'border:1px solid #d9d9d9',
    'border-radius:4px',
    'padding:0 10px',
    'background:#fff',
    'color:#222',
    'font-size:13px',
  ].join(';');

  const actionRow = document.createElement('div');
  actionRow.style.cssText = 'display:flex;gap:8px;width:100%;';

  const formatSelect = document.createElement('select');
  formatSelect.title = '选择导出格式';
  formatSelect.style.cssText = 'min-width:0;flex:1;height:36px;border:1px solid #d9d9d9;border-radius:4px;padding:0 8px;background:#fff;color:#222';
  formatSelect.innerHTML = [
    '<option value="gpx">GPX</option>',
    '<option value="kml">KML（两步路兼容）</option>',
    '<option value="kml-rich">KML（完整时序）</option>',
    '<option value="tcx">TCX</option>',
    '<option value="csv">CSV</option>',
    '<option value="json">JSON</option>',
  ].join('');

  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = '下载轨迹';
  button.title = '请求轨迹点和标注点并导出';
  button.style.cssText = [
    'height:36px',
    'padding:10px 16px',
    'border:0',
    'border-radius:4px',
    'background:#1677ff',
    'color:#fff',
    'font-size:14px',
    'cursor:pointer',
  ].join(';');

  button.addEventListener('click', async function () {
    button.disabled = true;
    button.textContent = '正在获取...';

    try {
      const trackId = manualInputMode
        ? parseTrackInput(trackInput.value)
        : getTrackIdFromPage();
      if (!trackId) {
        throw new Error('请输入有效的 Track ID 或两步路轨迹 URL');
      }
      await exportTrack(formatSelect.value, trackId);
      button.textContent = '下载完成';
    } catch (error) {
      console.error('[两步路] 请求失败：', error);
      button.textContent = '请求失败，点击重试';
      window.alert('获取轨迹数据失败：' + (error.message || error));
    } finally {
      button.disabled = false;
      setTimeout(function () {
        button.textContent = '下载轨迹';
      }, 2000);
    }
  });

  trackInput.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && !button.disabled) {
      event.preventDefault();
      button.click();
    }
  });

  panelHeader.append(panelTitle, closeButton);
  actionRow.append(formatSelect, button);
  if (manualInputMode) panelContent.append(trackInput);
  panelContent.append(actionRow);
  panel.append(panelHeader, panelContent);
  document.body.appendChild(panel);

  let dragging = false;
  let dragOffsetX = 0;
  let dragOffsetY = 0;

  function movePanel(clientX, clientY) {
    const rect = panel.getBoundingClientRect();
    const maxLeft = Math.max(0, window.innerWidth - rect.width);
    const maxTop = Math.max(0, window.innerHeight - rect.height);
    const left = Math.min(Math.max(0, clientX - dragOffsetX), maxLeft);
    const top = Math.min(Math.max(0, clientY - dragOffsetY), maxTop);
    panel.style.left = left + 'px';
    panel.style.top = top + 'px';
  }

  panelHeader.addEventListener('pointerdown', function (event) {
    if (event.target === closeButton) return;
    event.preventDefault();
    const rect = panel.getBoundingClientRect();
    dragging = true;
    dragOffsetX = event.clientX - rect.left;
    dragOffsetY = event.clientY - rect.top;
    panel.style.right = 'auto';
    panelHeader.setPointerCapture(event.pointerId);
  });

  panelHeader.addEventListener('pointermove', function (event) {
    if (!dragging) return;
    movePanel(event.clientX, event.clientY);
  });

  function stopDragging(event) {
    if (!dragging) return;
    dragging = false;
    if (panelHeader.hasPointerCapture(event.pointerId)) {
      panelHeader.releasePointerCapture(event.pointerId);
    }
  }

  panelHeader.addEventListener('pointerup', stopDragging);
  panelHeader.addEventListener('pointercancel', stopDragging);

  window.addEventListener('resize', function () {
    if (!panel.isConnected) return;
    const rect = panel.getBoundingClientRect();
    const left = Math.min(Math.max(0, rect.left), Math.max(0, window.innerWidth - rect.width));
    const top = Math.min(Math.max(0, rect.top), Math.max(0, window.innerHeight - rect.height));
    panel.style.right = 'auto';
    panel.style.left = left + 'px';
    panel.style.top = top + 'px';
  });
})();
