/**********************************************************************
 *  KULA: publish the People and Marriages tabs as a .kula file
 *
 *  @OnlyCurrentDoc
 *
 *  onOpen  builds the Kula menu.
 *  onEdit  gives a new person an ID and carries a rename through to every
 *          relationship cell that used the old name.
 *  The conversion itself is in export.gs.
 *********************************************************************/

var PEOPLE_TAB = 'People';
var MARRIAGES_TAB = 'Marriages';
var LINK_COLUMNS = {
  People: ['FATHER', 'MOTHER', 'SPOUSE', 'SPOUSE 2'],
  Marriages: ['PERSON 1', 'PERSON 2']
};

/** Add the Kula menu. */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Kula')
    .addItem('Export KULA file…', 'exportKulaFile')
    .addItem('Add missing IDs', 'addMissingIds')
    .addItem('Name this tree…', 'nameTree')
    .addToUi();
}

/** @param {Object} e Install event. */
function onInstall(e) {
  onOpen(e);
}

/**
 * Keep IDs and relationship cells in step with what was just typed.
 *
 * @param {Object} e Edit event.
 */
function onEdit(e) {
  if (!e || !e.range || e.range.getSheet().getName() !== PEOPLE_TAB) return;
  var sheet = e.range.getSheet();
  var columns = columnsOf_(sheet);
  if (e.range.getNumRows() === 1 && e.range.getNumColumns() === 1 && e.range.getRow() > 1) {
    carryRename_(sheet, columns, e);
  }
  assignIds_(sheet, columns);
}

/**
 * @param {SpreadsheetApp.Sheet} sheet A tab.
 * @return {Object<string, number>} 1-based column number of each header.
 */
function columnsOf_(sheet) {
  var columns = {};
  sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0].forEach(function (header, i) {
    if (header.trim()) columns[header.trim()] = i + 1;
  });
  return columns;
}

/**
 * Give every named person without an ID the next free `P` number. IDs are
 * stored as values, so sorting or moving rows never changes them.
 *
 * @param {SpreadsheetApp.Sheet} sheet People tab.
 * @param {Object<string, number>} columns From columnsOf_.
 * @return {number} How many IDs were added.
 */
function assignIds_(sheet, columns) {
  var lock = LockService.getDocumentLock();
  lock.waitLock(10000);
  try {
    var count = sheet.getLastRow() - 1;
    if (count < 1 || !columns.ID || !columns.NAME) return 0;
    var ids = sheet.getRange(2, columns.ID, count, 1).getDisplayValues();
    var names = sheet.getRange(2, columns.NAME, count, 1).getDisplayValues();
    var highest = ids.reduce(function (max, row) {
      var match = /^P(\d+)$/.exec(row[0].trim());
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0);
    var added = 0;
    names.forEach(function (row, i) {
      if (!row[0].trim() || ids[i][0].trim()) return;
      highest += 1;
      added += 1;
      sheet.getRange(i + 2, columns.ID).setValue('P' + ('00' + highest).slice(-Math.max(3, String(highest).length)));
    });
    return added;
  } finally {
    lock.releaseLock();
  }
}

/**
 * After NAME or KNOWN AS changes, rewrite the cells that used the old name.
 * Nothing is rewritten when the old or new name belongs to someone else too,
 * because that would join two people.
 *
 * @param {SpreadsheetApp.Sheet} sheet People tab.
 * @param {Object<string, number>} columns From columnsOf_.
 * @param {Object} e Single-cell edit event.
 */
function carryRename_(sheet, columns, e) {
  var column = e.range.getColumn();
  if (column !== columns.NAME && column !== columns['KNOWN AS']) return;
  var row = e.range.getRow();
  var name = sheet.getRange(row, columns.NAME).getDisplayValue().trim();
  var known = sheet.getRange(row, columns['KNOWN AS']).getDisplayValue().trim();
  var before = String(e.oldValue || '').trim();
  var oldKey = column === columns.NAME ? (known ? '' : before) : (before || name);
  var newKey = known || name;
  if (!oldKey || !newKey || oldKey === newKey) return;

  var others = readRows_(sheet).filter(function (person, i) { return i !== row - 2; }).map(personKey_);
  if (others.indexOf(oldKey) !== -1 || others.indexOf(newKey) !== -1) return;

  [PEOPLE_TAB, MARRIAGES_TAB].forEach(function (tab) {
    var target = e.source.getSheetByName(tab);
    if (!target || target.getLastRow() < 2) return;
    var targetColumns = columnsOf_(target);
    LINK_COLUMNS[tab].forEach(function (header) {
      if (!targetColumns[header]) return;
      var range = target.getRange(2, targetColumns[header], target.getLastRow() - 1, 1);
      range.getDisplayValues().forEach(function (cell, i) {
        var parts = cell[0].split(';').map(function (part) { return part.trim(); });
        if (parts.indexOf(oldKey) === -1) return;
        range.getCell(i + 1, 1).setValue(parts.map(function (part) { return part === oldKey ? newKey : part; }).join('; '));
      });
    });
  });
}

/**
 * Read a tab as objects keyed by header. Date cells become `14 Mar 1928`.
 *
 * @param {SpreadsheetApp.Sheet} sheet A tab.
 * @return {Object[]} One object per row below the header.
 */
function readRows_(sheet) {
  if (sheet.getLastRow() < 2) return [];
  var range = sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn());
  var values = range.getValues();
  var shown = range.getDisplayValues();
  var zone = sheet.getParent().getSpreadsheetTimeZone();
  var headers = shown[0].map(function (header) { return header.trim(); });
  return values.slice(1).map(function (row, r) {
    var record = {};
    headers.forEach(function (header, c) {
      var value = row[c];
      if (header === 'BIRTH TIME') {
        var time = /(\d{1,2}):(\d{2})/.exec(shown[r + 1][c]);
        record[header] = time ? ('0' + time[1]).slice(-2) + ':' + time[2] : '';
      } else if (Object.prototype.toString.call(value) === '[object Date]') {
        // Noon keeps old dates, with odd historical offsets, on the right day.
        record[header] = Utilities.formatDate(new Date(value.getTime() + 43200000), zone, 'd MMM yyyy');
      } else {
        record[header] = shown[r + 1][c];
      }
    });
    return record;
  });
}

/** Menu: give IDs to rows that were pasted in. */
function addMissingIds() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(PEOPLE_TAB);
  var added = sheet ? assignIds_(sheet, columnsOf_(sheet)) : 0;
  SpreadsheetApp.getUi().alert(sheet ? added + ' ID(s) added.' : 'There is no People tab.');
}

/**
 * Menu: set the tree's title, which also names the file in a vault.
 *
 * @return {string} The title, or an empty string when cancelled.
 */
function nameTree() {
  var ui = SpreadsheetApp.getUi();
  var reply = ui.prompt('Name this tree', 'The title shown in KULA. To replace a tree already in a vault, use its exact title.', ui.ButtonSet.OK_CANCEL);
  var title = reply.getSelectedButton() === ui.Button.OK ? reply.getResponseText().trim() : '';
  if (title) PropertiesService.getDocumentProperties().setProperty('KULA_TITLE', title);
  return title;
}

/**
 * Menu: build the bundle and offer it as a download. The file is made in the
 * browser, so the script needs no access to Drive.
 */
function exportKulaFile() {
  var ui = SpreadsheetApp.getUi();
  var book = SpreadsheetApp.getActiveSpreadsheet();
  var people = book.getSheetByName(PEOPLE_TAB);
  var marriages = book.getSheetByName(MARRIAGES_TAB);
  if (!people || !marriages) {
    ui.alert('This spreadsheet needs a People tab and a Marriages tab.');
    return;
  }
  var title = PropertiesService.getDocumentProperties().getProperty('KULA_TITLE') || nameTree();
  if (!title) return;

  var result = buildBundle_(readRows_(people), readRows_(marriages), { title: title, savedAt: new Date().toISOString() });
  if (!result.bundle) {
    ui.alert('Fix these, then export again:\n\n' + result.errors.slice(0, 20).join('\n'));
    return;
  }
  var stamp = Utilities.formatDate(new Date(), book.getSpreadsheetTimeZone(), 'yyyyMMdd-HHmm');
  var file = title.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') + '_KULA_' + stamp + '.kula';
  ui.showModalDialog(downloadDialog_(file, result), 'Export KULA file');
}

/**
 * @param {string} file Download name.
 * @param {{bundle: Object, warnings: string[]}} result From buildBundle_.
 * @return {HtmlService.HtmlOutput} Dialog with the download link and what was left out.
 */
function downloadDialog_(file, result) {
  var embed = function (value) { return JSON.stringify(value).replace(/</g, '\\u003c'); };
  var tree = result.bundle.tree;
  var html = '<style>body{font:14px sans-serif}a{display:inline-block;background:#6a8878;color:#eefff6;padding:8px 16px;border-radius:4px;text-decoration:none}</style>' +
    '<p>' + tree.people.length + ' people, ' + tree.families.length + ' families.</p>' +
    '<p><a id="get">Download</a></p><div id="left"></div><script>' +
    'var link=document.getElementById("get");' +
    'link.href=URL.createObjectURL(new Blob([JSON.stringify(' + embed(result.bundle) + ',null,2)],{type:"application/json"}));' +
    'link.download=' + embed(file) + ';' +
    'var warnings=' + embed(result.warnings) + ';' +
    'if(warnings.length){var box=document.getElementById("left");' +
    'box.appendChild(document.createElement("p")).textContent="Left out ("+warnings.length+"):";' +
    'var list=box.appendChild(document.createElement("ul"));' +
    'warnings.forEach(function(w){list.appendChild(document.createElement("li")).textContent=w;});}' +
    '</script>';
  return HtmlService.createHtmlOutput(html).setWidth(520).setHeight(420);
}
