import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:hive/hive.dart';
import 'package:path/path.dart' as p;
import 'package:uuid/uuid.dart';

import 'models/diary.dart';
import 'models/plan_task.dart';
import 'providers/diary_provider.dart';
import 'providers/plan_task_provider.dart';
import 'services/file_storage_service.dart';
import 'services/hive_service.dart';

typedef _Row = Map<String, dynamic>;
typedef _Rows = Map<String, _Row>;

const _limit = 6 * 1024 * 1024;
const _uuid = Uuid();
final _token = RegExp(r'^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$');
final _id = RegExp(r'^[^\s\x00-\x1f\x7f]{1,160}$', unicode: true);
final _stamp = RegExp(
  r'^(?!0000)\d{4}-\d\d-\d\d(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$',
);
const _diaryKeys = [
  'id',
  'title',
  'text',
  'at',
  'updated',
  'mood',
  'weather',
  'tags',
];
const _taskKeys = ['id', 'title', 'date', 'done', 'priority'];

class _Pause implements Exception {
  const _Pause(this.reason);
  final String reason;
}

bool _date(dynamic s, {bool dayOnly = false}) {
  if (s is! String ||
      s.length > 40 ||
      !_stamp.hasMatch(s) ||
      DateTime.tryParse(s) == null) {
    return false;
  }
  final day = s.substring(0, 10);
  return DateTime.parse(day).toIso8601String().startsWith(day) &&
      (!dayOnly ||
          (day == s &&
              day.compareTo('1900-01-01') >= 0 &&
              day.compareTo('2099-12-31') <= 0));
}

bool _valid(_Row r, bool task) {
  final title = r['title'];
  final id = r['id'];
  if (id is! String ||
      id.length > 160 ||
      !_id.hasMatch(id) ||
      title is! String) {
    return false;
  }
  if (task) {
    return title.length <= 100 &&
        title.trim().isNotEmpty &&
        !title.contains(RegExp(r'[\x00-\x1f]')) &&
        _date(r['date'], dayOnly: true) &&
        r['done'] is bool &&
        TaskPriority.values.any((v) => v.name == r['priority']);
  }
  final text = r['text'];
  final tags = r['tags'];
  return title.length <= 160 &&
      text is String &&
      text.length <= 20000 &&
      (title.trim().isNotEmpty || text.trim().isNotEmpty) &&
      _date(r['at']) &&
      _date(r['updated']) &&
      (r['mood'] == null || MoodType.values.any((v) => v.name == r['mood'])) &&
      (r['weather'] == null ||
          WeatherType.values.any((v) => v.name == r['weather'])) &&
      tags is List &&
      tags.length <= 20 &&
      tags.every((t) => t is String && t.length <= 48 && t.trim().isNotEmpty);
}

_Rows _index(dynamic rows, bool task) {
  final keys = task ? _taskKeys : _diaryKeys;
  if (rows is! List || rows.length > (task ? 60 : 1000)) {
    throw const _Pause('超过 1000 篇日记或 60 条计划上限，已暂停');
  }
  final out = <String, _Row>{};
  for (final row in rows) {
    if (row is! _Row ||
        row.length != keys.length ||
        !keys.every(row.containsKey) ||
        !_valid(row, task) ||
        out.containsKey(row['id'])) {
      throw const _Pause('同步数据格式或标识异常，已暂停');
    }
    out[row['id']] = {for (final key in keys) key: row[key]};
  }
  if (!task &&
      utf8.encode(jsonEncode({'version': 1, 'entries': rows})).length >
          2 * 1024 * 1024) {
    throw const _Pause('日记内容超过汐屿的 2 MiB 上限，已暂停');
  }
  return out;
}

String _time(DateTime value) => DateTime.fromMillisecondsSinceEpoch(
  value.millisecondsSinceEpoch,
).toIso8601String();

/// Only plain string inserts are reversible. No embeds or attributes cross
/// the boundary. A literal JSON-looking paragraph is still valid text.
(String, bool) _project(Diary d) {
  var readOnly =
      d.attachments.isNotEmpty ||
      (d.decorations?.isNotEmpty ?? false) ||
      (d.mediaMap?.isNotEmpty ?? false) ||
      d.audioPath != null ||
      d.videoPath != null ||
      d.drawingData != null ||
      d.transcription != null ||
      d.videoThumbnail != null ||
      d.audioAmplitudes != null ||
      d.videoDuration != null ||
      d.audioDuration != null;
  final text = d.content;
  if (text.trimLeft().startsWith('[') || text.trimLeft().startsWith('{')) {
    try {
      final value = jsonDecode(text);
      final ops = value is Map ? value['ops'] : value;
      if (ops is List &&
          (value is Map ||
              ops.any(
                (o) =>
                    o is Map &&
                    ['insert', 'delete', 'retain'].any(o.containsKey),
              ))) {
        final plain = StringBuffer();
        readOnly |= value is Map && value.length != 1;
        for (final op in ops) {
          if (op is Map && op['insert'] is String) {
            plain.write(op['insert']);
            readOnly |= op.length != 1;
          } else {
            readOnly = true;
          }
        }
        return (plain.toString().replaceFirst(RegExp(r'\n$'), ''), readOnly);
      }
    } on FormatException {
      // Avoid exposing a malformed Delta containing private paths.
      if (text.contains('"insert"') || text.contains('"ops"')) {
        return ('', true);
      }
    }
  }
  return (text, readOnly);
}

bool _complex(PlanTask task) =>
    task.isPartial ||
    task.hasCosts ||
    task.syncedActuals.isNotEmpty ||
    task.projectId != null ||
    task.projectTaskId != null ||
    task.alarmTime != null;

class _Snapshot {
  _Snapshot(this.user, Set<String> previous) {
    final diaryList = HiveService.getDiaries(user)
      ..sort((a, b) => a.id.compareTo(b.id));
    for (final d in diaryList) {
      if (d.isLocked || d.type != DiaryType.text) {
        if (previous.contains(d.id)) protectedEntries.add(d.id);
        continue;
      }
      final (text, readOnly) = _project(d);
      final row = <String, dynamic>{
        'id': d.id,
        'title': d.title,
        'text': text,
        'at': _time(d.createdAt),
        'updated': _time(d.updatedAt),
        'mood': d.mood?.name,
        'weather': d.weather?.name,
        'tags': List.of(d.tags),
      };
      if (readOnly && text.trim().isEmpty && d.title.trim().isEmpty) {
        if (previous.contains(d.id)) protectedEntries.add(d.id);
        continue;
      }
      if (readOnly) protectedEntries.add(d.id);
      entries.add(row);
    }
    final plans = HiveService.getTasksByUser(user)
      ..sort((a, b) => a.id.compareTo(b.id));
    for (final t in plans) {
      if (_complex(t)) protectedTasks.add(t.id);
      tasks.add({
        'id': t.id,
        'title': t.title,
        'date': _time(t.date).substring(0, 10),
        'done': t.isCompleted,
        'priority': t.priority.name,
      });
    }
    _index(entries, false);
    _index(tasks, true);
  }

  final String user;
  final entries = <_Row>[];
  final tasks = <_Row>[];
  final protectedEntries = <String>{};
  final protectedTasks = <String>{};

  _Row get payload => {
    'entries': entries,
    'tasks': tasks,
    'protectedEntries': protectedEntries.toList(),
    'protectedTasks': protectedTasks.toList(),
  };
  late final fingerprint = jsonEncode(payload);
}

Future<void> _atomic(File file, _Row value) async {
  final bytes = utf8.encode(jsonEncode(value));
  if (bytes.length > _limit) throw const _Pause('同步快照超过 6 MiB，已暂停');
  final tmp = File('${file.path}.${_uuid.v4()}.tmp');
  try {
    await tmp.writeAsBytes(bytes, flush: true);
    await tmp.rename(file.path);
  } finally {
    if (await tmp.exists()) await tmp.delete();
  }
}

Future<_Row> _read(File file) async {
  if (await FileSystemEntity.type(file.path, followLinks: false) !=
      FileSystemEntityType.file) {
    throw const _Pause('同步目录存在无效文件，已暂停');
  }
  final stream = file.openRead(0, _limit + 1);
  final bytes = await stream.fold<List<int>>([], (a, b) => a..addAll(b));
  if (bytes.length > _limit) throw const _Pause('同步快照超过 6 MiB，已暂停');
  final value = jsonDecode(utf8.decode(bytes));
  if (value is! _Row) throw const _Pause('同步快照格式无效，已暂停');
  return value;
}

bool _same(_Row? a, _Row? b) => jsonEncode(a) == jsonEncode(b);

/// Validate both collections and prepare all writes before touching Hive.
class _Change {
  _Change(_Snapshot current, _Row desk) : user = current.user {
    final oldEntries = _index(current.entries, false);
    final oldTasks = _index(current.tasks, true);
    final entries = _index(desk['entries'], false);
    final tasks = _index(desk['tasks'], true);
    final diaryBox = Hive.box<Diary>('diaries');
    final taskBox = Hive.box<PlanTask>('plan_tasks');
    void check(String id, bool isNew, bool readOnly) {
      if (readOnly) throw const _Pause('不允许改写受保护的日记或计划');
      if (isNew &&
          (diaryBox.containsKey(id) ||
              taskBox.containsKey(id) ||
              (entries.containsKey(id) && tasks.containsKey(id)) ||
              utf8.encode(id).length > 255)) {
        throw const _Pause('记录标识已占用或不可写，已暂停');
      }
    }

    for (final id in {...oldEntries.keys, ...entries.keys}) {
      final before = oldEntries[id];
      final row = entries[id];
      if (_same(before, row)) continue;
      check(id, before == null, current.protectedEntries.contains(id));
      final old = diaryBox.get(id);
      if (before != null) {
        if (old == null ||
            old.userId != user ||
            old.isLocked ||
            old.type != DiaryType.text) {
          throw const _Pause('日记已变更，等待重新同步');
        }
        backupEntries.add({
          ...before,
          'content': old.content,
          'folderName': old.folderName,
          'paperColor': old.paperColor,
          'borderStyle': old.borderStyle,
          'hPad': old.hPad,
          'vPad': old.vPad,
        });
      }
      if (row == null) {
        deletedDiaries.add(old!);
        continue;
      }
      diaryWrites[id] = Diary(
        id: id,
        userId: user,
        type: DiaryType.text,
        title: row['title'],
        content: old != null && row['text'] == before?['text']
            ? old.content
            : jsonEncode([
                {'insert': '${row['text'] as String}\n'},
              ]),
        mood: row['mood'] == null ? null : MoodType.values.byName(row['mood']),
        weather: row['weather'] == null
            ? null
            : WeatherType.values.byName(row['weather']),
        tags: List<String>.from(row['tags']),
        createdAt: DateTime.parse(row['at']).toLocal(),
        updatedAt: DateTime.parse(row['updated']).toLocal(),
        // The source app's duplicate-title fallback takes the first eight
        // characters of an ID. Imported IDs can be shorter or contain paths.
        folderName: old?.folderName ?? '汐屿_${_uuid.v4()}',
        paperColor: old?.paperColor,
        borderStyle: old?.borderStyle,
        hPad: old?.hPad,
        vPad: old?.vPad,
      );
    }

    var order = HiveService.getTasksByUser(
      user,
    ).fold<int>(0, (n, t) => n <= t.sortOrder ? t.sortOrder + 1 : n);
    for (final id in {...oldTasks.keys, ...tasks.keys}) {
      final before = oldTasks[id];
      final row = tasks[id];
      if (_same(before, row)) continue;
      check(id, before == null, current.protectedTasks.contains(id));
      final old = taskBox.get(id);
      if (before != null) {
        if (old == null || old.userId != user || _complex(old)) {
          throw const _Pause('计划已变更，等待重新同步');
        }
        backupTasks.add({
          ...before,
          'createdAt': _time(old.createdAt),
          'sortOrder': old.sortOrder,
        });
        affectedDays.add(old.date);
      }
      if (row == null) {
        deletedTasks.add(id);
        continue;
      }
      final day = DateTime.parse(row['date']);
      affectedDays.add(day);
      taskWrites[id] = PlanTask(
        id: id,
        userId: user,
        title: row['title'],
        date: day,
        createdAt: old?.createdAt ?? DateTime.now(),
        priority: TaskPriority.values.byName(row['priority']),
        completed: row['done'],
        status: row['done'] ? PlanTaskStatus.completed : PlanTaskStatus.pending,
        sortOrder: old?.sortOrder ?? order++,
      );
    }
  }
  final String user;
  final backupEntries = <_Row>[];
  final backupTasks = <_Row>[];
  final diaryWrites = <String, Diary>{};
  final taskWrites = <String, PlanTask>{};
  final deletedDiaries = <Diary>[];
  final deletedTasks = <String>[];
  final affectedDays = <DateTime>{};

  Future<void> commit() async {
    final diaries = Hive.box<Diary>('diaries');
    final tasks = Hive.box<PlanTask>('plan_tasks');
    // Enqueue every optimistic Hive update in the same isolate turn as the
    // last precondition check. An I/O failure never generates an ack.
    await Future.wait([
      if (diaryWrites.isNotEmpty) diaries.putAll(diaryWrites),
      if (taskWrites.isNotEmpty) tasks.putAll(taskWrites),
      if (deletedDiaries.isNotEmpty)
        diaries.deleteAll(deletedDiaries.map((d) => d.id)),
      if (deletedTasks.isNotEmpty) tasks.deleteAll(deletedTasks),
    ]);
    await Future.wait([diaries.flush(), tasks.flush()]);
  }

  Future<void> mirror() async {
    for (final diary in diaryWrites.values) {
      if (HiveService.getCurrentUserId() != user) return;
      if (identical(Hive.box<Diary>('diaries').get(diary.id), diary)) {
        await FileStorageService.writeDiaryFile(diary);
      }
    }
    for (final day in affectedDays) {
      if (HiveService.getCurrentUserId() != user) return;
      await FileStorageService.writeDailyPlanFile(user, day);
    }
    // Do not call recursive folder deletion for remotely removed diaries.
    // Retire only an exact matching plain-text JSON mirror alongside it.
    for (final d in deletedDiaries) {
      if (HiveService.getCurrentUserId() != user) return;
      final root = await FileStorageService.diaryDir();
      final name = d.folderName;
      bool leaf(String s) =>
          s.isNotEmpty &&
          s != '.' &&
          s != '..' &&
          !s.contains(RegExp(r'[\\/:*?"<>|\x00-\x1f]')) &&
          !s.endsWith('.') &&
          !s.endsWith(' ');
      final files = <File>[];
      if (leaf(d.id)) files.add(File(p.join(root.path, '${d.id}.json')));
      if (name != null && leaf(name)) {
        final folder = p.join(root.path, name);
        if (await FileSystemEntity.type(folder, followLinks: false) ==
            FileSystemEntityType.directory) {
          files.add(File(p.join(folder, '$name.json')));
        }
      }
      for (final file in files) {
        if (await FileSystemEntity.type(file.path, followLinks: false) !=
            FileSystemEntityType.file) {
          continue;
        }
        try {
          final row = await _read(file);
          if (row['app'] == FileStorageService.appTag &&
              row['kind'] == 'diary' &&
              row['type'] == 'text' &&
              row['id'] == d.id &&
              row['content'] == d.content &&
              !Hive.box<Diary>('diaries').containsKey(d.id)) {
            await file.rename('${file.path}.${_uuid.v4()}.removed');
          }
        } on FormatException {
          // A foreign or damaged mirror must be left untouched.
        }
      }
    }
  }
}

/// One active Windows session per link directory. No web server, account
/// credentials, model provider or external process is needed.
class XiyuLink {
  XiyuLink({
    required this.root,
    required this.onChange,
    String Function()? issueId,
  }) : _issueId = issueId ?? _uuid.v4;
  final String Function() _issueId;
  final Directory root;
  final VoidCallback onChange;
  final message = ValueNotifier<String>('正在检查本机连接');
  final _subscriptions = <StreamSubscription<dynamic>>[];
  Timer? _timer;
  RandomAccessFile? _lock;
  late Box _meta;
  late final _peer = File(p.join(root.path, 'moyi.peer.json'));
  late final _desk = File(p.join(root.path, 'moyi.desk.json'));
  String? _user;
  String _scope = '', _rev = '', _ack = '';
  String? _paused;
  Set<String> _previous = {};
  _Snapshot? _last;
  (DateTime, int)? _seen;
  Future<void> _tail = Future.value();
  bool _dirty = true, _checking = false, _closed = false;
  bool get enabled => _user != null;
  bool get _allowed =>
      !_closed && enabled && HiveService.getCurrentUserId() == _user;
  bool ready = false;

  Future<void> _enqueue(Future<void> Function() job) {
    return _tail = _tail.then((_) async {
      try {
        await job();
      } catch (_) {
        message.value = '连接暂停，请检查本机目录和权限后重试';
      }
    });
  }

  Future<void> start({bool watch = true}) => _enqueue(() async {
    if (ready || _closed) return;
    _meta = await Hive.openBox('xiyu_link_v1');
    ready = true;
    message.value = '仅同步当前账号的文字日记和计划';
    final user = _meta.get('enabledUser') as String?;
    if (user != null) {
      if (user == HiveService.getCurrentUserId()) {
        await _connect(user);
      } else {
        await _meta.delete('enabledUser');
        if (await root.exists()) {
          // A previous process may have been terminated without closing.
          await _connect(user, cleanupOnly: true);
        }
        message.value = '账号已切换，请重新确认同步';
      }
    }
    if (watch) {
      for (final stream in [
        Hive.box<Diary>('diaries').watch(),
        Hive.box<PlanTask>('plan_tasks').watch(),
      ]) {
        _subscriptions.add(stream.listen((_) => _dirty = true));
      }
      _subscriptions.add(
        Hive.box('settings').watch(key: 'current_user_id').listen((event) {
          if (enabled && event.value != _user) unawaited(disable());
        }),
      );
      _timer = Timer.periodic(const Duration(seconds: 1), (_) {
        if (enabled && !_checking) unawaited(poll());
      });
    }
  });

  Future<void> enable(String confirmedUser) => _enqueue(() async {
    if (_closed || !ready || enabled) return;
    if (confirmedUser.isEmpty ||
        HiveService.getCurrentUserId() != confirmedUser) {
      message.value = '请确认当前账号后再开启';
      return;
    }
    await _connect(confirmedUser);
  });

  Future<void> _connect(String user, {bool cleanupOnly = false}) async {
    await root.create(recursive: true);
    final owner = File(p.join(root.path, 'moyi.owner.lock'));
    if (await FileSystemEntity.type(root.path, followLinks: false) !=
            FileSystemEntityType.directory ||
        await FileSystemEntity.type(owner.path, followLinks: false) ==
            FileSystemEntityType.link) {
      throw const _Pause('同步目录不可用');
    }
    final handle = await owner.open(mode: FileMode.append);
    try {
      await handle.lock(FileLock.exclusive);
    } on FileSystemException {
      await handle.close();
      message.value = '已有墨忆实例使用该连接，请先退出';
      return;
    }
    _lock = handle;
    try {
      final scopes = Map<String, String>.from(
        _meta.get('scopes', defaultValue: const {}),
      );
      _scope = scopes.putIfAbsent(user, _issueId);
      if (cleanupOnly) {
        _rev = _meta.get('published-$_scope', defaultValue: '');
        await _disconnect(true);
        return;
      }
      _ack = _meta.get('ack-$_scope', defaultValue: '');
      _previous = Set<String>.from(
        _meta.get('known-$_scope', defaultValue: const []),
      );
      _rev = '';
      _last = null;
      _seen = null;
      _paused = null;
      _user = user;
      _dirty = true;
      await _meta.putAll({'enabledUser': user, 'scopes': scopes});
      await _tick();
    } catch (_) {
      await _disconnect(true);
      rethrow;
    }
  }

  Future<void> poll({bool force = false}) => _enqueue(() async {
    if (_closed || !enabled) return;
    if (force) _dirty = true;
    _checking = true;
    try {
      await _tick();
    } finally {
      _checking = false;
    }
  });

  Future<void> _tick() async {
    if (!_allowed) {
      await _disconnect(true);
      return;
    }
    final stat = await _desk.stat();
    final mark = (stat.modified, stat.size);
    if (!_dirty && _seen == mark && await _peer.exists()) return;
    _dirty = false;
    try {
      final actual = _Snapshot(_user!, _previous);
      if (_last?.fingerprint != actual.fingerprint ||
          _paused != null ||
          !await _peer.exists()) {
        await _publish(actual);
      }
      if (!_allowed) return;
      if (stat.type == FileSystemEntityType.file) {
        final desk = await _read(_desk);
        if (desk['scope'] == _scope &&
            desk['base'] == _rev &&
            desk['op'] != _ack) {
          final op = desk['op'];
          if (desk.length != 6 ||
              desk['version'] != 1 ||
              op is! String ||
              !_token.hasMatch(op)) {
            throw const _Pause('工作台请求格式无效，已暂停');
          }
          await _apply(actual, desk, op);
        }
      }
      _seen = mark;
    } on _Pause catch (e) {
      _seen = mark;
      await _block(e.reason);
    } on FormatException {
      _seen = mark;
      await _block('工作台文件无法解析，已暂停');
    } catch (_) {
      _dirty = true;
      await _block('写入未完成，请检查磁盘和目录权限');
    }
  }

  Future<void> _publish(_Snapshot data) async {
    if (!_allowed) return;
    final next = _issueId();
    final known = <String>{
      for (final row in data.entries) row['id'],
      ...data.protectedEntries,
    };
    await _meta.put('known-$_scope', known.toList());
    if (!_allowed) return;
    await _atomic(_peer, {
      'version': 1,
      'scope': _scope,
      'rev': next,
      'ack': _ack,
      ...data.payload,
    });
    _previous = known;
    _rev = next;
    await _meta.put('published-$_scope', next);
    _paused = null;
    _last = data;
    final n = data.entries.length;
    final m = data.tasks.length;
    message.value = '已连接 · $n 篇日记 · $m 条计划';
  }

  Future<void> _block(String reason) async {
    if (!_allowed) return;
    message.value = reason;
    if (_paused == reason && await _peer.exists()) return;
    final next = _issueId();
    await _atomic(_peer, {
      'version': 1,
      'scope': _scope,
      'rev': next,
      'ack': _ack,
      'blocked': reason,
      'entries': [],
      'tasks': [],
    });
    _paused = reason;
    _rev = next;
    await _meta.put('published-$_scope', next);
    _last = null;
  }

  Future<void> _apply(_Snapshot actual, _Row desk, String op) async {
    final change = _Change(actual, desk);
    if (change.backupEntries.isNotEmpty || change.backupTasks.isNotEmpty) {
      final recovery = Directory(
        p.join(p.dirname(_meta.path!), 'xiyu_recovery', _scope),
      );
      await recovery.create(recursive: true);
      await _atomic(File(p.join(recovery.path, '$op.json')), {
        'version': 1,
        'op': op,
        'savedAt': _time(DateTime.now()),
        'entries': change.backupEntries,
        'tasks': change.backupTasks,
      });
    }
    // Re-read both inputs after every asynchronous preparation step.
    final latest = await _read(_desk);
    if (!_allowed ||
        !_same(latest, desk) ||
        _Snapshot(_user!, _previous).fingerprint != actual.fingerprint) {
      _dirty = true;
      return;
    }
    // Re-check global primary keys and non-projected metadata, too.
    final fresh = _Change(actual, desk);
    if (jsonEncode([fresh.backupEntries, fresh.backupTasks]) !=
        jsonEncode([change.backupEntries, change.backupTasks])) {
      _dirty = true;
      return;
    }
    try {
      await fresh.commit();
    } finally {
      if (_allowed) onChange();
    }
    if (!_allowed) return;
    await fresh.mirror();
    if (!_allowed) return;
    await _meta.put('ack-$_scope', op);
    _ack = op;
    await _publish(_Snapshot(_user!, _previous));
  }

  Future<void> disable() => _enqueue(() => _disconnect(true));

  Future<void> _disconnect(bool forget) async {
    final lock = _lock;
    _user = null;
    _last = null;
    _lock = null;
    try {
      if (forget && ready) await _meta.delete('enabledUser');
      if (lock != null && _rev.isNotEmpty && await _peer.exists()) {
        final value = await _read(_peer);
        if (value['scope'] == _scope && value['rev'] == _rev) {
          await _peer.delete();
        }
      }
      message.value = '已停用 · 已同步到工作台的副本保留';
    } finally {
      await lock?.close();
    }
  }

  Future<void> close() {
    _timer?.cancel();
    return _enqueue(() async {
      if (_closed) return;
      _closed = true;
      for (final subscription in _subscriptions) {
        await subscription.cancel();
      }
      await _disconnect(false);
    });
  }
}

XiyuLink? _running;

Future<void> closeXiyuLink() async {
  await _running?.close();
}

final xiyuLinkProvider = Provider<XiyuLink>((ref) {
  final local = Platform.environment['LOCALAPPDATA'];
  final link = XiyuLink(
    root: Directory(p.join(local ?? '', 'XiyuDesk', 'links-v1')),
    onChange: () {
      ref.read(diaryProvider.notifier).refresh();
      ref.read(planTaskProvider.notifier).refresh();
    },
  );
  _running = link;
  if (Platform.isWindows && local != null && p.isAbsolute(local)) {
    unawaited(link.start());
  } else {
    link.message.value = '当前环境不支持 Windows 本机连接';
  }
  ref.onDispose(() => unawaited(link.close()));
  return link;
});

class XiyuLinkTile extends ConsumerWidget {
  const XiyuLinkTile({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final link = ref.watch(xiyuLinkProvider);
    return ValueListenableBuilder<String>(
      valueListenable: link.message,
      builder: (context, status, _) => SwitchListTile(
        secondary: const Icon(Icons.sync_rounded),
        title: const Text('汐屿工作台 · 双向同步'),
        subtitle: Text(status),
        value: link.enabled,
        onChanged: !link.ready
            ? null
            : (active) async {
                if (!active) {
                  await link.disable();
                  return;
                }
                final user = HiveService.getCurrentUserId();
                if (user == null) {
                  link.message.value = '请先登录或进入离线账号';
                  return;
                }
                final agreed = await showDialog<bool>(
                  context: context,
                  builder: (context) => AlertDialog(
                    title: const Text('连接当前账号到本机汐屿？'),
                    content: const SingleChildScrollView(
                      child: Text(
                        '双方运行时，当前账号的文字日记和计划会自动同步，编辑和删除在两边生效。'
                        '带格式、附件的文字日记和复杂计划只读，锁定与非文字日记不传输。\n\n'
                        '数据以明文保存在本机用户目录，同一 Windows 用户下的程序可以读取。'
                        '工作台同步修改前的副本保存在墨忆的 xiyu_recovery 目录。'
                        '停用、切换账号或后续锁定原文不会自动清除已同步副本。\n\n'
                        '请同时在汐屿工作台中确认连接。',
                      ),
                    ),
                    actions: [
                      TextButton(
                        onPressed: () => Navigator.pop(context, false),
                        child: const Text('取消'),
                      ),
                      FilledButton(
                        onPressed: () => Navigator.pop(context, true),
                        child: const Text('连接当前账号'),
                      ),
                    ],
                  ),
                );
                if (agreed == true) await link.enable(user);
              },
      ),
    );
  }
}
