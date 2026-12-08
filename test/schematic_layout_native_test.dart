// Copyright (C) 2026 Intel Corporation
// SPDX-License-Identifier: BSD-3-Clause

import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:rohd_schematic_viewer/src/services/schematic_layout_native.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('native ELK lays out connected nodes using bundled assets', () async {
    final engine = SchematicLayoutEngineNative();
    addTearDown(engine.forceDispose);

    final result = await engine.computeLayoutFromElkGraph(
      jsonEncode({
        'id': 'root',
        'layoutOptions': {'elk.algorithm': 'layered'},
        'children': [
          {'id': 'a', 'width': 40, 'height': 30},
          {'id': 'b', 'width': 40, 'height': 30},
        ],
        'edges': [
          {
            'id': 'wire',
            'sources': ['a'],
            'targets': ['b'],
          },
        ],
      }),
    );

    expect(result.error, isNull);
    expect(engine.checkDependencies().elk, isTrue);
    expect(result.instances.map((node) => node.id), containsAll(['a', 'b']));
    expect(result.edges, hasLength(1));
    expect(result.width, greaterThan(40));
    expect(result.height, greaterThan(30));
  },
      skip: !Platform.isMacOS &&
          !(Platform.isLinux &&
              Platform.environment.containsKey('LIBQUICKJSC_TEST_PATH')));
}
