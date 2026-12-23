# Skúška na skutočných súboroch

23. 12. 2026. Súbory sú len stiahnuté do `.cache/models/` (git ich ignoruje) a nie sú súčasťou repozitára.
Zdroje: 3MF Consortium (BSD-2-Clause), PrusaSlicer, OrcaSlicer a BambuStudio (AGPL-3.0), vždy na uvedenom commite.
Rozmery a počty trojuholníkov zo všetkých čitateľných súborov sedia s druhým, nezávislým výpočtom (rozdiel pod 0,001 mm).
Čas a pamäť sú zo servera pri zaťažení od iných úloh.

| Súbor | Čo to je | Trojuholníky | Rozmery mm | Čas | Pamäť | Zdroj |
|---|---|---|---|---|---|---|
| box | kváder, sedí | 12 | 10,0 × 20,0 × 30,0 | 0,1 s | 18 MB | [box.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/core/box.3mf) |
| cylinder | valec | 88 | 20,0 × 19,8 × 20,0 | 0,1 s | 18 MB | [cylinder.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/core/cylinder.3mf) |
| cylinders | viac objektov na doske | 528 | 62,0 × 40,6 × 20,0 | 0,2 s | 18 MB | [multiple_cylinders.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/core/multiple_cylinders.3mf) |
| sphere | guľa: malý dotyk, previs, prevrátenie | 2880 | 20,0 × 20,0 × 20,0 | 0,2 s | 20 MB | [sphere.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/core/sphere.3mf) |
| torus | prstenec | 2200 | 24,0 × 24,0 × 4,0 | 0,1 s | 20 MB | [torus.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/core/torus.3mf) |
| gears | organické tvary ozubených kolies | 30636 | 79,6 × 47,7 × 76,4 | 3,7 s | 43 MB | [heartgears.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/core/heartgears.3mf) |
| chain | reťaz, 40 telies | 7680 | 219,9 × 140,7 × 16,0 | 1,4 s | 23 MB | [dodeca_chain_loop.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/core/dodeca_chain_loop.3mf) |
| box-prod | rozšírenie Production | 12 | 10,0 × 20,0 × 30,0 | 0,2 s | 18 MB | [box_prod.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/production/box_prod.3mf) |
| gears-prod | Production, viac súčiastok | 25692 | 168,0 × 125,1 × 33,6 | 3,6 s | 36 MB | [cube_gears_prod.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/production/cube_gears_prod.3mf) |
| box-slice | rozšírenie Slice; súbor má mierku 1,01 | 12 | 10,1 × 20,2 × 30,3 | 0,1 s | 18 MB | [box_sliced.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/slices/box_sliced.3mf) |
| beams | len priečky, žiadne trojuholníky: správne odmietnuté | odmietnuté |  | 0,1 s | 17 MB | [pyramid.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/beam%20lattice/pyramid.3mf) |
| scan | sken z Kinectu (organický povrch) | 282544 | 90,8 × 49,9 × 147,6 | 11,6 s | 248 MB | [kinect_scan.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/material/kinect_scan.3mf) |
| items | dve položky s transformáciami | 60 | 70,0 × 60,0 × 30,0 | 0,1 s | 18 MB | [MUSTPASS_Chapter3.2c_MultipleItemsTransform.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/validation%20tests/_archive/3mf-Verify/MUSTPASS/MUSTPASS_Chapter3.2c_MultipleItemsTransform.3mf) |
| bad-utf | zámerne chybný súbor: správne odmietnutý | odmietnuté |  | 0,1 s | 17 MB | [MUSTFAIL_Chapter2.3.2a_NonUTF_Encoding.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/validation%20tests/_archive/3mf-Verify/MUSTFAIL/MUSTFAIL_Chapter2.3.2a_NonUTF_Encoding.3mf) |
| prusa-stl | binárne STL | 614 | 91,5 × 19,5 × 3,0 | 0,1 s | 19 MB | [Prusa.stl](https://raw.githubusercontent.com/prusa3d/PrusaSlicer/e45e1e9d08781ef3aac1bfaed6af4be1e14b23fb/tests/data/test_3mf/Prusa.stl) |
| seam | Benchy v 3MF | 225154 | 60,0 × 31,0 × 48,0 | 12,8 s | 207 MB | [seam_test_object.3mf](https://raw.githubusercontent.com/prusa3d/PrusaSlicer/e45e1e9d08781ef3aac1bfaed6af4be1e14b23fb/tests/data/seam_test_object.3mf) |
| prusa-prod | sieť je v súbore naruby: správne nahlásené | 12 | 10,0 × 10,0 × 10,0 | 0,1 s | 18 MB | [production_ext.3mf](https://raw.githubusercontent.com/prusa3d/PrusaSlicer/e45e1e9d08781ef3aac1bfaed6af4be1e14b23fb/src/slic3r-shared/test/data/test_3mf/production_ext.3mf) |
| roundtrip | 6 telies na doske | 72 | 179,5 × 81,0 × 36,0 | 0,3 s | 18 MB | [fdm_roundtrip1.3mf](https://raw.githubusercontent.com/prusa3d/PrusaSlicer/e45e1e9d08781ef3aac1bfaed6af4be1e14b23fb/src/slic3r-shared/test/data/fdm_roundtrip1.3mf) |
| ascii-odd | neobvykle zapísané textové STL | 12 | 20,0 × 20,0 × 20,0 | 0,1 s | 18 MB | [20mmbox-nonstandard.stl](https://raw.githubusercontent.com/prusa3d/PrusaSlicer/e45e1e9d08781ef3aac1bfaed6af4be1e14b23fb/tests/data/test_stl/ASCII/20mmbox-nonstandard.stl) |
| utf-name | názov s diakritikou | 12 | 20,0 × 20,0 × 20,0 | 0,1 s | 18 MB | [20mmbox-čřšřěá.stl](https://raw.githubusercontent.com/bambulab/BambuStudio/9d78c04efd9d0bb9354c1b7ee547a291c5d9f50e/tests/data/test_stl/Ger%C3%A4te/20mmbox-%C4%8D%C5%99%C5%A1%C5%99%C4%9B%C3%A1.stl) |
| benchy | 3DBenchy, zverejnené rozmery 60 × 31 × 48 mm | 225154 | 60,0 × 31,0 × 48,0 | 11,5 s | 201 MB | [3DBenchy.stl](https://raw.githubusercontent.com/bambulab/BambuStudio/9d78c04efd9d0bb9354c1b7ee547a291c5d9f50e/resources/model/3DBenchy.stl) |
| fdm-test | testovací model tlačiarne s kolíkmi okolo 1 mm | 57546 | 75,0 × 70,0 × 92,0 | 3,0 s | 61 MB | [ksr_FDMTest.stl](https://raw.githubusercontent.com/bambulab/BambuStudio/9d78c04efd9d0bb9354c1b7ee547a291c5d9f50e/resources/model/ksr_FDMTest.stl) |
| flowrate | kalibračná doska, plochy hrubé 1 až 2 vrstvy | 6920 | 124,0 × 94,0 × 1,4 | 0,7 s | 28 MB | [flowrate-test-pass1.3mf](https://raw.githubusercontent.com/bambulab/BambuStudio/9d78c04efd9d0bb9354c1b7ee547a291c5d9f50e/resources/calib/filament_flow/flowrate-test-pass1.3mf) |
| pa-pattern | malá doštička | 12 | 5,0 × 5,0 × 0,8 | 0,1 s | 18 MB | [pa_pattern.3mf](https://raw.githubusercontent.com/bambulab/BambuStudio/9d78c04efd9d0bb9354c1b7ee547a291c5d9f50e/resources/calib/pressure_advance/pa_pattern.3mf) |
| orca-badge | odznak, 39 telies | 72586 | 95,9 × 111,1 × 1,6 | 8,2 s | 74 MB | [OrcaBadge.3mf](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/handy_models/OrcaBadge.3mf) |
| orca-plate | 30 prekrývajúcich sa telies, duté časti | 256568 | 75,2 × 75,0 × 55,3 | 15,8 s | 210 MB | [OrcaSliced.3mf](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/handy_models/OrcaSliced.3mf) |
| shared | zdieľaná sieť pre viac súčiastok | 48 | 82,0 × 5,0 × 4,0 | 0,1 s | 18 MB | [shared_mesh_components.3mf](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/tests/data/test_3mf/shared_mesh_components.3mf) |
| tower | teplotná veža pre pásovú tlačiareň (presahuje podložku) | 3274 | 40,0 × 348,6 × 35,6 | 0,8 s | 20 MB | [belt_temp_tower_250_230.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/calib/temperature_tower/belt_temp_tower_250_230.stl) |

## Iné jednotky a pokazené siete

| Súbor | Čo sa potvrdilo | Trojuholníky | Zdroj |
|---|---|---|---|
| extra1 | jednotky centimeter: kocka 100 mm | 12 | [multiprop-opaque.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/material/multiprop-opaque.3mf) |
| bed1 | uzavretá sieť s 32 otočenými stenami (potvrdené druhým výpočtom) | 412 | [M5-CE-bed.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Anker/M5-CE-bed.stl) |
| bed9 | otvorená sieť: 3 diery (spolu 132 hrán) | 854 | [creality_ender3s1plus_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Creality/creality_ender3s1plus_buildplate_model.stl) |
| bed18 | otvorená sieť: diera z 3 hrán | 1781 | [flashforge_g2s_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Flashforge/flashforge_g2s_buildplate_model.stl) |
| bed19 | otvorená sieť: 416 otvorených hrán, 12 telies | 1040 | [Folgertech_FT5_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Folgertech/Folgertech_FT5_buildplate_model.stl) |
| bed23 | otvorené hrany aj hrana s viac ako dvoma stenami | 205 | [mbl480-printbed.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Meltingplot/mbl480-printbed.stl) |
| bed30 | 316 hrán s medzerou pod 0,000001 mm: správne zvarené, sieť uzavretá | 1200 | [SeeMeCNC_Buildplate_Model_500.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/SeeMeCNC/SeeMeCNC_Buildplate_Model_500.stl) |

## Ďalšie skontrolované súbory

Ukážky 3MF Consortium a modely podložiek tlačiarní z OrcaSlicer a PrusaSlicer. Všetky prešli bez pádu;
rozmery a počty trojuholníkov sedia s druhým výpočtom. Ďalšie otvorené siete medzi nimi: creality_ender3v3se_buildplate_model.stl, Plate.stl, coreonel_bed.stl, ratrig-vcore-bed-400.stl.

- [pyramid_vertexcolor.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/material/pyramid_vertexcolor.3mf)
- [rhombicuboctahedron_color.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/material/rhombicuboctahedron_color.3mf)
- [sphere_logo.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/material/sphere_logo.3mf)
- [sphere_prod.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/production/sphere_prod.3mf)
- [torus_proc.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/production/torus_proc.3mf)
- [sphere_sliced.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/slices/sphere_sliced.3mf)
- [torus_sliced.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/examples/slices/torus_sliced.3mf)
- [MUSTPASS_Chapter2.1_PartsRelationships.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/validation%20tests/_archive/3mf-Verify/MUSTPASS/MUSTPASS_Chapter2.1_PartsRelationships.3mf)
- [MUSTPASS_Chapter2.2_PartNaming.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/validation%20tests/_archive/3mf-Verify/MUSTPASS/MUSTPASS_Chapter2.2_PartNaming.3mf)
- [MUSTPASS_Chapter2.3a_IgnorableMarkup.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/validation%20tests/_archive/3mf-Verify/MUSTPASS/MUSTPASS_Chapter2.3a_IgnorableMarkup.3mf)
- [MUSTPASS_Chapter3.2b_UnitsMeasurementMM.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/validation%20tests/_archive/3mf-Verify/MUSTPASS/MUSTPASS_Chapter3.2b_UnitsMeasurementMM.3mf)
- [MUSTPASS_Chapter3.2c_MultipleItemsTransform.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/validation%20tests/_archive/3mf-Verify/MUSTPASS/MUSTPASS_Chapter3.2c_MultipleItemsTransform.3mf)
- [MUSTPASS_Chapter3.4.1c_MustIgnoreUndefinedMetadataName.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/validation%20tests/_archive/3mf-Verify/MUSTPASS/MUSTPASS_Chapter3.4.1c_MustIgnoreUndefinedMetadataName.3mf)
- [MUSTPASS_Chapter3.4.2_MetaData_Resources_Build.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/validation%20tests/_archive/3mf-Verify/MUSTPASS/MUSTPASS_Chapter3.4.2_MetaData_Resources_Build.3mf)
- [MUSTPASS_Chapter3.4.3a_MustNotOutputNonReferencedObjects.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/validation%20tests/_archive/3mf-Verify/MUSTPASS/MUSTPASS_Chapter3.4.3a_MustNotOutputNonReferencedObjects.3mf)
- [MUSTPASS_Chapter4.1_ExplicitSupport.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/validation%20tests/_archive/3mf-Verify/MUSTPASS/MUSTPASS_Chapter4.1_ExplicitSupport.3mf)
- [MUSTPASS_Chapter4.2_Components.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/validation%20tests/_archive/3mf-Verify/MUSTPASS/MUSTPASS_Chapter4.2_Components.3mf)
- [MUSTPASS_Chapter5.1a_MaterialResources_CompositeAndMultiProperties.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/validation%20tests/_archive/3mf-Verify/MUSTPASS/MUSTPASS_Chapter5.1a_MaterialResources_CompositeAndMultiProperties.3mf)
- [MUSTPASS_Chapter5.1b_MaterialResources_MultiObjects_CompositeAndMultiProperties.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/validation%20tests/_archive/3mf-Verify/MUSTPASS/MUSTPASS_Chapter5.1b_MaterialResources_MultiObjects_CompositeAndMultiProperties.3mf)
- [MUSTPASS_Chapter5.1c_MaterialResources_sRGB_RGB_Colors.3mf](https://raw.githubusercontent.com/3MFConsortium/3mf-samples/665e20dc4d7777fd4c9702bca86a2d4028440337/validation%20tests/_archive/3mf-Verify/MUSTPASS/MUSTPASS_Chapter5.1c_MaterialResources_sRGB_RGB_Colors.3mf)
- [Anycubic Kobra 3 V2_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Anycubic/Anycubic%20Kobra%203%20V2_buildplate_model.stl)
- [anycubic_4maxpro2_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Anycubic/anycubic_4maxpro2_buildplate_model.stl)
- [anycubic_kobraplus_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Anycubic/anycubic_kobraplus_buildplate_model.stl)
- [artillery_sidewinderx2_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Artillery/artillery_sidewinderx2_buildplate_model.stl)
- [BIQU_Hurakan_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/BIQU/BIQU_Hurakan_buildplate_model.stl)
- [chuanying_x1_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Chuanying/chuanying_x1_buildplate_model.stl)
- [creality_cr10v2_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Creality/creality_cr10v2_buildplate_model.stl)
- [creality_ender3v3se_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Creality/creality_ender3v3se_buildplate_model.stl)
- [creality_ender5s_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Creality/creality_ender5s_buildplate_model.stl)
- [creality_k2_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Creality/creality_k2_buildplate_model.stl)
- [dremel_3d20_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Dremel/dremel_3d20_buildplate_model.stl)
- [elegoo_neptune3_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Elegoo/elegoo_neptune3_buildplate_model.stl)
- [elegoo_neptune4pro_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Elegoo/elegoo_neptune4pro_buildplate_model.stl)
- [felix_pro_l_series_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/FELIX%20Printers/felix_pro_l_series_buildplate_model.stl)
- [flsun_qqspro_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/FLSun/flsun_qqspro_buildplate_model.stl)
- [mini_bed.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Kingroon/mini_bed.stl)
- [m3d_enabler_D8500_bed_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/M3D/m3d_enabler_D8500_bed_model.stl)
- [250_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/MagicMaker/250_buildplate_model.stl)
- [Plate.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/OpenEYE/Plate.stl)
- [coreonel_bed.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Prusa/coreonel_bed.stl)
- [qidi_q2_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Qidi/qidi_q2_buildplate_model.stl)
- [qidi_xplus4_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Qidi/qidi_xplus4_buildplate_model.stl)
- [raise3d_pro3_buildplate_model.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Raise3D/raise3d_pro3_buildplate_model.stl)
- [ratrig-vcore-bed-400.stl](https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/4e77c393d776b213151f2492d7c8df5158e39be2/resources/profiles/Ratrig/ratrig-vcore-bed-400.stl)
