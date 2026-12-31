import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:hive/hive.dart';
import 'package:moyi_diary/src/models/diary.dart';
import 'package:moyi_diary/src/models/plan_task.dart';
import 'package:moyi_diary/src/services/hive_service.dart';
import 'package:moyi_diary/src/xiyu_link.dart';
import 'package:path/path.dart' as p;
import 'package:uuid/uuid.dart';

typedef Row = Map<String, dynamic>;
const user = 'synthetic-moyi-user';
const other = 'synthetic-other-user';
final day = DateTime(2026, 12, 29, 9, 3, 19, 640);
Diary diary(
  String id, {
  String owner = user,
  String? locked,
  String? content,
  List<String> files = const [],
}) => Diary(
  id: id,
  userId: owner,
  type: DiaryType.text,
  title: '周二笔记',
  content: content ?? '今日读书',
  createdAt: day,
  updatedAt: day,
  mood: MoodType.calm,
  weather: WeatherType.sunny,
  tags: ['阅读'],
  paperColor: 'blue',
  attachments: files,
  passwordHash: locked,
);
PlanTask task(String id, {String owner = user, String? alarm}) => PlanTask(
  id: id,
  userId: owner,
  title: '归还图书',
  createdAt: day,
  date: day,
  alarmTime: alarm,
);
Row simpleTask(String id) => {
  'id': id,
  'title': '查看计划',
  'date': '2026-12-30',
  'done': false,
  'priority': 'medium',
};

void main() {
  late Directory dir, root;
  late File incoming, outgoing;
  late XiyuLink link;
  late int refresh;
  XiyuLink createLink() => XiyuLink(root: root, onChange: () => refresh++);
  Future<Row> peer() async => jsonDecode(await outgoing.readAsString());
  Future<String> submit(
    Row snapshot, {
    List? entries,
    List? tasks,
    String? scope,
    String? base,
    String? op,
  }) async {
    final operation = op ?? const Uuid().v4();
    await incoming.writeAsString(
      jsonEncode({
        'version': 1,
        'scope': scope ?? snapshot['scope'],
        'base': base ?? snapshot['rev'],
        'op': operation,
        'entries': entries ?? snapshot['entries'],
        'tasks': tasks ?? snapshot['tasks'],
      }),
      flush: true,
    );
    await link.poll(force: true);
    return operation;
  }

  setUp(() async {
    refresh = 0;
    dir = await Directory.systemTemp.createTemp('xiyu-moyi-test-');
    root = Directory(p.join(dir.path, 'links'));
    outgoing = File(p.join(root.path, 'moyi.peer.json'));
    incoming = File(p.join(root.path, 'moyi.desk.json'));
    Hive.init(dir.path);
    await HiveService.init();
    await HiveService.setStorageDir(p.join(dir.path, 'mirror'));
    await HiveService.setCurrentUserId(user);
    link = createLink();
    await link.start(watch: false);
  });

  tearDown(() async {
    await link.close();
    await Hive.close();
    await dir.delete(recursive: true);
  });

  test('explicit opt-in, scoped plain projections and safe fixture', () async {
    final fixture = Platform.environment['XIYU_FIXTURE_DIR'];
    final command = fixture == null
        ? null
        : File(p.join(fixture, 'moyi.desk.json'));
    final replay = command != null && await command.exists();
    if (replay) {
      final source = jsonDecode(
        await File(p.join(fixture!, 'moyi.peer.json')).readAsString(),
      );
      final ids = <String>[source['scope'], source['rev']];
      await link.close();
      link = XiyuLink(
        root: root,
        onChange: () => refresh++,
        issueId: () => ids.isEmpty ? const Uuid().v4() : ids.removeAt(0),
      );
      await link.start(watch: false);
    }
    await HiveService.saveDiary(diary('plain'));
    await HiveService.saveDiary(
      diary(
        'formatted',
        content:
            '[{"insert":"格式化文字","attributes":{"bold":true}},{"insert":{"image":"never-expose"}},{"insert":"\n"}]'
                .replaceAll('\n', r'\n'),
      ),
    );
    await HiveService.saveDiary(
      diary('locked', locked: 'synthetic', content: 'hidden-body'),
    );
    await HiveService.saveDiary(diary('other-id', owner: other));
    await HiveService.saveDiary(diary('attached', files: ['never-expose']));
    await HiveService.saveTask(task('simple'));
    await HiveService.saveTask(task('with-alarm', alarm: '08:00'));
    await HiveService.saveTask(task('other-task', owner: other));
    await link.poll();
    expect(await root.exists(), false);
    await link.enable(other);
    expect(await root.exists(), false);
    await link.enable(user);
    final first = await peer();
    expect(first['ack'], '');
    expect(first['entries'], hasLength(3));
    expect(first['tasks'], hasLength(2));
    expect(first['protectedEntries'], ['attached', 'formatted']);
    expect(first['protectedTasks'], ['with-alarm']);
    final text = jsonEncode(first);
    for (final excluded in [
      user,
      other,
      'never-expose',
      'locked',
      'hidden-body',
      'other-id',
      'other-task',
    ]) {
      expect(text, isNot(contains(excluded)));
    }
    await link.poll(force: true);
    expect(await peer(), first);
    if (replay) {
      final before = jsonDecode(
        await File(p.join(fixture!, 'moyi.peer.json')).readAsString(),
      );
      expect(first, before);
      final request = jsonDecode(await command.readAsString());
      await command.copy(incoming.path);
      await link.poll();
      final ack = await peer();
      expect(ack['ack'], request['op'], reason: link.message.value);
      expect(ack['entries'], unorderedEquals(request['entries']));
      expect(ack['tasks'], unorderedEquals(request['tasks']));
      expect(ack['protectedEntries'], first['protectedEntries']);
      expect(ack['protectedTasks'], first['protectedTasks']);
      expect(
        HiveService.getDiaries(user).firstWhere((d) => d.id == 'plain').content,
        contains('从汐屿桌面写回墨忆的新内容'),
      );
      expect(HiveService.getDiaries(user).any((d) => d.title == '来自汐屿'), true);
      expect(
        HiveService.getTasksByUser(
          user,
        ).firstWhere((t) => t.id == 'simple').isCompleted,
        true,
      );
      expect(
        HiveService.getTasksByUser(
          user,
        ).firstWhere((t) => t.id == 'with-alarm').alarmTime,
        '08:00',
      );
      await outgoing.copy(p.join(fixture, 'moyi.ack.json'));
    } else if (fixture != null) {
      await Directory(fixture).create(recursive: true);
      await outgoing.copy(p.join(fixture, 'moyi.peer.json'));
    }
    await link.disable();
    expect(await outgoing.exists(), false);
    expect(HiveService.getDiaries(user), hasLength(replay ? 5 : 4));
  });

  final script = Platform.environment['XIYU_INTEROP_SCRIPT'];
  test(
    'real Windows Flutter + Xiyu link service, bidirectional handshake',
    () async {
      Future<void> run(String action) async {
        final result = await Process.run('node', [script!, root.path, action]);
        expect(result.exitCode, 0, reason: result.stderr.toString());
      }

      await HiveService.saveDiary(diary('plain'));
      await HiveService.saveDiary(diary('protected', files: ['fake']));
      await HiveService.saveTask(task('simple'));
      await link.enable(user);
      await run('propose');
      await link.poll();
      expect(
        HiveService.getDiaries(user).firstWhere((d) => d.id == 'plain').content,
        contains('工作台修改'),
      );
      expect(HiveService.getTasksByUser(user).single.isCompleted, true);
      await HiveService.saveDiary(diary('plain', content: '墨忆再次修改'));
      await link.poll(force: true);
      await run('finish');
    },
    skip: script == null,
  );

  test(
    'startup retires a stale publication only if it owned that revision',
    () async {
      await link.enable(user);
      final before = await peer();
      await link.close();
      await outgoing.writeAsString(jsonEncode(before));
      await HiveService.setCurrentUserId(other);
      link = createLink();
      await link.start(watch: false);
      expect(link.enabled, false);
      expect(await outgoing.exists(), false);
      await link.enable(other);
      final foreign = {...await peer(), 'rev': const Uuid().v4()};
      await link.close();
      await outgoing.writeAsString(jsonEncode(foreign));
      await HiveService.setCurrentUserId(user);
      link = createLink();
      await link.start(watch: false);
      expect(link.enabled, false);
      expect(await peer(), foreign);
    },
  );

  test('edits, adds, deletes, ack, mirrors, recovery and restart', () async {
    await HiveService.saveDiary(diary('plain'));
    await HiveService.saveTask(task('simple'));
    await link.enable(user);
    final first = await peer();
    final edit = <String, dynamic>{
      ...first['entries'].single as Row,
      'text': '修改文字\n第二行',
      'mood': 'happy',
    };
    final add = {...edit, 'id': 'second', 'text': '[{"insert":"literal"}]'};
    final op = await submit(
      first,
      entries: [edit, add],
      tasks: [
        {...simpleTask('simple'), 'priority': 'high', 'done': true},
        simpleTask('second-task'),
      ],
    );
    final second = await peer();
    expect(second['ack'], op, reason: link.message.value);
    expect(second['entries'], [edit, add]);
    expect(refresh, 1);
    expect(
      HiveService.getDiaries(
        user,
      ).firstWhere((d) => d.id == 'plain').paperColor,
      'blue',
    );
    expect(
      HiveService.getTasksByUser(
        user,
      ).firstWhere((t) => t.id == 'simple').isCompleted,
      true,
    );
    expect(Directory(p.join(dir.path, 'mirror', '日记')).existsSync(), true);
    expect(Directory(p.join(dir.path, 'mirror', '计划')).existsSync(), true);
    await link.poll(force: true);
    expect(refresh, 1);
    await link.close();
    expect(await outgoing.exists(), false);
    await Hive.close();
    Hive.init(dir.path);
    await HiveService.init();
    link = createLink();
    await link.start(watch: false);
    final restarted = await peer();
    expect(restarted['ack'], op);
    expect(restarted['scope'], first['scope']);
    expect(restarted['rev'], isNot(first['rev']));
    final delete = await submit(restarted, entries: [], tasks: []);
    expect((await peer())['ack'], delete);
    expect(HiveService.getTasksByUser(user), isEmpty);
    expect(HiveService.getDiaries(user), isEmpty);
    final recovery = File(
      p.join(dir.path, 'xiyu_recovery', first['scope'], '$delete.json'),
    );
    final saved = jsonDecode(await recovery.readAsString());
    expect(saved['entries'], hasLength(2));
    expect(saved['tasks'], hasLength(2));
    final mirrors = await Directory(
      p.join(dir.path, 'mirror', '日记'),
    ).list(recursive: true).toList();
    expect(
      mirrors.whereType<File>().where((f) => f.path.endsWith('.removed')),
      hasLength(2),
    );
  });

  test('stale or wrong scope, diary locked later and account change', () async {
    await HiveService.saveDiary(diary('plain'));
    await link.enable(user);
    final first = await peer();
    await submit(first, entries: [], scope: const Uuid().v4());
    await submit(first, entries: [], base: const Uuid().v4());
    expect(await peer(), first);
    await HiveService.saveDiary(diary('plain', content: 'local edit'));
    await submit(first, entries: []);
    final changed = await peer();
    expect(changed['ack'], '');
    expect(changed['entries'].single['text'], 'local edit');
    await HiveService.saveDiary(diary('plain', locked: 'synthetic'));
    await submit(changed, entries: []);
    final hidden = await peer();
    expect(hidden['entries'], isEmpty);
    expect(hidden['protectedEntries'], ['plain']);
    await HiveService.setCurrentUserId(other);
    await link.poll();
    expect(link.enabled, false);
    expect(await outgoing.exists(), false);
    await link.enable(other);
    expect((await peer())['scope'], isNot(first['scope']));
    expect(HiveService.getDiaries(user).single.isLocked, true);
  });

  test(
    'protected changes, cross-account or cross-type collisions cannot mutate',
    () async {
      await HiveService.saveDiary(diary('attachment', files: ['secret-path']));
      await HiveService.saveDiary(diary('other-id', owner: other));
      await HiveService.saveTask(task('alarm', alarm: '08:00'));
      await link.enable(user);
      for (final reject in [
        'attachment',
        'alarm',
        'other-id',
        'bad-day',
        'cross-type',
      ]) {
        final original = await peer();
        final items = original['entries'] as List;
        final tasks = original['tasks'] as List;
        await submit(
          original,
          entries: reject == 'attachment' ? [] : items,
          tasks: [
            if (reject != 'alarm') ...tasks,
            if (reject == 'other-id') simpleTask('other-id'),
            if (reject == 'bad-day')
              {...simpleTask('invalid'), 'date': '2026-02-29'},
            if (reject == 'cross-type') simpleTask('attachment'),
          ],
        );
        expect((await peer())['blocked'], isNotNull, reason: reject);
        expect(refresh, 0);
        await incoming.delete();
        await link.poll(force: true);
        expect((await peer())['blocked'], isNull);
      }
      expect(HiveService.getDiaries(other).single.id, 'other-id');
      expect(HiveService.getTasksByUser(user).single.alarmTime, '08:00');
      expect(HiveService.getDiaries(user).single.attachments, ['secret-path']);
    },
  );

  test(
    'damaged or over-limit inputs never publish a truncated diary set',
    () async {
      await HiveService.saveDiary(diary('long', content: '一' * 20001));
      await link.enable(user);
      expect((await peer())['blocked'], isNotNull);
      await HiveService.saveDiary(diary('long'));
      await link.poll(force: true);
      expect((await peer())['entries'], hasLength(1));
      await incoming.writeAsString('{"version":1,');
      await link.poll(force: true);
      expect((await peer())['blocked'], isNotNull);
      await incoming.writeAsString(' ' * (6 * 1024 * 1024 + 1));
      await link.poll(force: true);
      expect((await peer())['blocked'], contains('6 MiB'));
      expect(refresh, 0);
      await outgoing.writeAsString(
        jsonEncode({'scope': const Uuid().v4(), 'rev': const Uuid().v4()}),
      );
      await link.disable();
      expect(await outgoing.exists(), true);
    },
  );

  test(
    'automatic Hive observation and desk polling without import/export',
    () async {
      await link.close();
      link = createLink();
      await link.start();
      await link.enable(user);
      await HiveService.saveTask(task('timer'));
      Future<void> until(Future<bool> Function() condition) async {
        for (var n = 0; n < 60; n++) {
          if (await condition()) return;
          await Future<void>.delayed(const Duration(milliseconds: 100));
        }
        fail(link.message.value);
      }

      await until(() async => (await peer())['tasks'].length == 1);
      final current = await peer();
      final op = const Uuid().v4();
      await incoming.writeAsString(
        jsonEncode({
          'version': 1,
          'op': op,
          'scope': current['scope'],
          'base': current['rev'],
          'entries': [],
          'tasks': [
            {...simpleTask('timer'), 'done': true},
          ],
        }),
      );
      await until(() async => (await peer())['ack'] == op);
      expect(HiveService.getTasksByUser(user).single.isCompleted, true);
      await HiveService.setCurrentUserId(other);
      await until(() async => !await outgoing.exists());
      expect(link.enabled, false);
    },
  );
}
