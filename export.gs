/**
 * Turns the rows of the People and Marriages tabs into a `.kula` bundle.
 *
 * Nothing here touches a Google service, so `scripts/test_sheet_export.mjs`
 * runs it under Node. Rows are plain objects keyed by column header, with date
 * cells already written as text such as `14 Mar 1928`.
 */

/** Vedic columns of People and the `.kula` field each one fills. */
var VEDIC_COLUMNS = {
  'GOTRA': 'gotra',
  'VEDA': 'veda',
  'SHAKHA': 'shakha',
  'SUTRA': 'sutra',
  'NAKSHATRA': 'nakshatra',
  'KULA DEVATHA': 'kula_devatha',
  'SAMPRADAYA': 'sampradaya',
  'ACHARYA THIRUMALIGAI': 'acharya_thirumaligai',
  'PURVIKAM': 'purvikam'
};

/** Columns of People that record how a death is observed. */
var RITUAL_COLUMNS = {
  'DEATH MASA': 'death_masa',
  'DEATH PAKSHA': 'death_paksha',
  'DEATH TITHI': 'death_tithi'
};

/**
 * A cell as trimmed text.
 *
 * @param {Object} row Row keyed by header.
 * @param {string} header Column name.
 * @return {string} The text, or an empty string.
 */
function cellText_(row, header) {
  var value = row[header];
  return value === undefined || value === null ? '' : String(value).trim();
}

/**
 * What the relationship dropdowns call a person.
 *
 * @param {Object} row People row.
 * @return {string} KNOWN AS, or NAME when that is blank.
 */
function personKey_(row) {
  return cellText_(row, 'KNOWN AS') || cellText_(row, 'NAME');
}

/**
 * Split a full name. A trailing parenthetical is a nickname and the last word
 * is the surname.
 *
 * @param {string} full NAME cell.
 * @return {{display: string, given: string, surname: string, nickname: string}} Parts.
 */
function splitName_(full) {
  var text = full;
  var nickname = '';
  var match = text.match(/\s*\(([^)]*)\)\s*$/);
  if (match) {
    nickname = match[1].trim();
    text = text.slice(0, match.index).trim();
  }
  var parts = text.split(/\s+/);
  var surname = parts.length > 1 ? parts.pop() : '';
  return { display: text, given: parts.join(' '), surname: surname, nickname: nickname };
}

/**
 * The time value of a full date such as `14 Mar 1928`.
 *
 * @param {string} text Date text, optionally followed by a time.
 * @return {number|null} Milliseconds, or null when the date is partial.
 */
function dayOf_(text) {
  var months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  var match = /^(\d{1,2})\s+([A-Za-z]{3})[A-Za-z]*\s+(\d{4})/.exec(text || '');
  if (!match) return null;
  var month = months.indexOf(match[2].toLowerCase());
  return month < 0 ? null : Date.UTC(Number(match[3]), month, Number(match[1]));
}

/**
 * The four-digit year in a date.
 *
 * @param {string} text Date text.
 * @return {number|null} Year, or null.
 */
function yearIn_(text) {
  var match = /\b(1[5-9]\d\d|20\d\d)\b/.exec(text || '');
  return match ? Number(match[1]) : null;
}

/**
 * Build one person from a People row. A living person keeps only the town of
 * the birthplace.
 *
 * @param {Object} row People row.
 * @return {Object} `.kula` person.
 */
function buildPerson_(row) {
  var id = cellText_(row, 'ID');
  var full = cellText_(row, 'NAME') || cellText_(row, 'KNOWN AS');
  var parts = splitName_(full);
  var known = cellText_(row, 'KNOWN AS');
  var alternates = [];
  [parts.nickname, known].forEach(function (other) {
    if (other && other !== parts.display && alternates.indexOf(other) === -1) alternates.push(other);
  });

  var born = cellText_(row, 'BORN');
  var died = cellText_(row, 'DIED');
  var time = cellText_(row, 'BIRTH TIME');
  var living = !died && cellText_(row, 'STATUS').toLowerCase() !== 'deceased';
  var place = cellText_(row, 'BIRTHPLACE');
  if (living) place = place.split(',')[0].trim();
  if (born && time && dayOf_(born) !== null && time !== '00:00') born += ', ' + time;

  var gender = cellText_(row, 'GENDER').charAt(0).toUpperCase();
  var person = {
    id: id,
    gender: gender === 'M' || gender === 'F' ? gender : 'O',
    living: living,
    name: { display: parts.display, given: parts.given, surname: parts.surname, alternates: alternates },
    attributes: { PID: id }
  };
  if (born || place) person.birth = { date: born, place: place };
  if (died) person.death = { date: died, place: '' };
  if (cellText_(row, 'EMAIL')) person.attributes.EMAIL = cellText_(row, 'EMAIL');
  if (cellText_(row, 'NOTES')) person.attributes.NOTES = cellText_(row, 'NOTES');

  [[VEDIC_COLUMNS, 'vedic'], [RITUAL_COLUMNS, 'ritual']].forEach(function (group) {
    Object.keys(group[0]).forEach(function (header) {
      var value = cellText_(row, header);
      if (!value) return;
      person[group[1]] = person[group[1]] || {};
      person[group[1]][group[0][header]] = value;
    });
  });
  return person;
}

/**
 * Convert the sheet to a bundle. Contradictions are left out and listed, so one
 * bad cell does not stop the rest of the tree. Problems that make identity
 * ambiguous (a missing or repeated ID or Known as) stop the export.
 *
 * @param {Object[]} peopleRows People rows keyed by header.
 * @param {Object[]} marriageRows Marriages rows keyed by header.
 * @param {{title: string, savedAt: string}} options Tree title and timestamp.
 * @return {{bundle: Object|null, errors: string[], warnings: string[]}} The
 *   bundle is null when there are errors.
 */
function buildBundle_(peopleRows, marriageRows, options) {
  var errors = [];
  var warnings = [];
  var rows = peopleRows.filter(function (row) { return personKey_(row); });
  var byKey = Object.create(null);
  var ids = Object.create(null);
  rows.forEach(function (row) {
    var key = personKey_(row);
    var id = cellText_(row, 'ID');
    if (!id) errors.push(key + ' has no ID. Run Kula, Add missing IDs.');
    else if (ids[id]) errors.push('Two people share the ID ' + id + '.');
    if (byKey[key]) errors.push('Two people are known as "' + key + '".');
    ids[id] = true;
    byKey[key] = row;
  });
  if (!rows.length) errors.push('The People tab is empty.');
  if (errors.length) return { bundle: null, errors: errors, warnings: warnings };

  var people = rows.map(buildPerson_);
  var byId = Object.create(null);
  people.forEach(function (person) { byId[person.id] = person; });

  var families = [];
  var familyByPair = Object.create(null);
  var parentsOf = Object.create(null);

  /** The family of a couple or lone parent, created on first use. */
  function familyFor(father, mother) {
    var pair = (father || '') + '|' + (mother || '');
    if (!familyByPair[pair]) {
      var family = { id: 'F' + (families.length + 1), children: [] };
      if (father) family.father = father;
      if (mother) family.mother = mother;
      familyByPair[pair] = family;
      families.push(family);
    }
    return familyByPair[pair];
  }

  /** The ID a relationship cell names, or an empty string with a warning. */
  function lookup(text, who, column) {
    if (!text) return '';
    if (!byKey[text]) {
      warnings.push(who + ': ' + column + ' "' + text + '" is not in People, so it was left out.');
      return '';
    }
    return cellText_(byKey[text], 'ID');
  }

  /** True when `ancestor` is `id` or one of its parents, grandparents and so on. */
  function descends(id, ancestor, seen) {
    if (id === ancestor) return true;
    if (seen[id]) return false;
    seen[id] = true;
    return (parentsOf[id] || []).some(function (parent) { return descends(parent, ancestor, seen); });
  }

  /** The partner slots of a couple: a known man as father, a known woman as mother. */
  function couple(one, two) {
    var swap = byId[one].gender === 'F' || byId[two].gender === 'M';
    return swap ? familyFor(two, one) : familyFor(one, two);
  }

  rows.forEach(function (row) {
    var key = personKey_(row);
    var id = cellText_(row, 'ID');
    var parents = ['FATHER', 'MOTHER'].map(function (column) {
      var text = cellText_(row, column);
      if (text.indexOf(';') !== -1) {
        warnings.push(key + ': ' + column + ' names two people ("' + text + '"), so it was left out.');
        return '';
      }
      var parent = lookup(text, key, column);
      if (parent && descends(parent, id, Object.create(null))) {
        warnings.push(key + ': ' + column + ' "' + text + '" is also their descendant, so it was left out.');
        return '';
      }
      return parent;
    });
    parentsOf[id] = parents.filter(Boolean);
    if (parentsOf[id].length) familyFor(parents[0], parents[1]).children.push(id);
  });

  rows.forEach(function (row) {
    var key = personKey_(row);
    var id = cellText_(row, 'ID');
    ['SPOUSE', 'SPOUSE 2'].forEach(function (column) {
      var spouse = lookup(cellText_(row, column), key, column);
      if (spouse && spouse !== id) couple(id, spouse);
    });
  });

  marriageRows.forEach(function (row) {
    var first = cellText_(row, 'PERSON 1');
    var second = cellText_(row, 'PERSON 2');
    if (!first || !second) return;
    var label = 'Marriage of ' + first + ' and ' + second;
    var one = lookup(first, label, 'PERSON 1');
    var two = lookup(second, label, 'PERSON 2');
    if (!one || !two || one === two) return;
    var family = couple(one, two);
    var date = cellText_(row, 'DATE');
    if (!date) return;
    var day = dayOf_(date);
    var impossible = day !== null && [one, two].some(function (id) {
      var born = dayOf_(byId[id].birth && byId[id].birth.date);
      var died = dayOf_(byId[id].death && byId[id].death.date);
      return (died !== null && day > died) || (born !== null && day - born < 14 * 365 * 86400000);
    });
    if (impossible) warnings.push(label + ': the date ' + date + ' cannot be right, so it was left out.');
    else family.marriage = date;
  });

  // Eldest first; children without a birth year keep their sheet order.
  families.forEach(function (family) {
    family.children = family.children
      .map(function (id, order) {
        return { id: id, order: order, year: yearIn_(byId[id].birth && byId[id].birth.date) || 9999 };
      })
      .sort(function (a, b) { return a.year - b.year || a.order - b.order; })
      .map(function (child) { return child.id; });
  });

  var tree = { title: options.title, home: people[0].id, people: people, families: families, notes: [] };
  return {
    bundle: { schema: 'kula.bundle/1', saved_at: options.savedAt, tree: tree, vedic: null, panchang: null },
    errors: errors,
    warnings: warnings
  };
}
