/* Voyage Amérique du Sud : appli hors ligne.
   Toutes les données viennent de data/voyage.json.
   Tout est enregistré sur le téléphone (localStorage) puis synchronisé entre les profils connectés (Supabase). */
(function () {
  'use strict';

  var CLE_PLAN = 'voyage-plan-v1';
  var JOUR = 86400000;
  var TUILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

  var TYPES = {
    vol: { ico: '✈️', nom: 'Vol' },
    bus: { ico: '🚌', nom: 'Bus' },
    train: { ico: '🚆', nom: 'Train' },
    voiture: { ico: '🚗', nom: 'Voiture' },
    activite: { ico: '🎟️', nom: 'Visite / activité' },
    hebergement: { ico: '🛏️', nom: 'Hébergement' },
    autre: { ico: '📌', nom: 'Autre' }
  };
  var STATUTS = { prevu: 'Prévu', option: 'Option', suggestion: 'Suggestion' };

  /* Moyens de transport entre les étapes (champ "trajet" de chaque étape). */
  var MODES = {
    vol: { ico: '✈️', nom: 'Avion', couleur: '#2b6cb0', tirets: '2 8' },
    bus: { ico: '🚌', nom: 'Bus', couleur: '#b9532f', tirets: '8 6' },
    train: { ico: '🚆', nom: 'Train', couleur: '#5b3f8c', tirets: null },
    voiture: { ico: '🚗', nom: 'Voiture', couleur: '#2f7a45', tirets: null },
    van: { ico: '🚐', nom: 'Van', couleur: '#2f7a45', tirets: null },
    colectivo: { ico: '🚐', nom: 'Colectivo', couleur: '#b9532f', tirets: '8 6' },
    tour: { ico: '🚐', nom: 'Excursion organisée', couleur: '#b9532f', tirets: '8 6' },
    taxi: { ico: '🚕', nom: 'Taxi', couleur: '#b9532f', tirets: '8 6' },
    bateau: { ico: '⛴️', nom: 'Bateau', couleur: '#1f8fa6', tirets: '2 8' },
    marche: { ico: '🥾', nom: 'À pied', couleur: '#6b7280', tirets: '1 6' },
    velo: { ico: '🚲', nom: 'Vélo', couleur: '#6b7280', tirets: '1 6' }
  };
  var STATUTS_TRAJET = { propose: 'Proposé', choisi: 'Choisi', reserve: 'Réservé' };
  var CLASSE_TRAJET = { propose: 'suggestion', choisi: 'option', reserve: 'prevu' };

  function icones(t) {
    return (t.modes || []).map(function (m) { return (MODES[m] || { ico: '📍' }).ico; }).join(' ');
  }
  function nomsModes(t) {
    return (t.modes || []).map(function (m) { return (MODES[m] || { nom: m }).nom; }).join(' + ');
  }
  /* Distance et temps de conduite (champs "km" et "duree" du trajet), hors pauses et frontières */
  function dureeTrajet(t) {
    return t && t.km ? t.km.toLocaleString('fr-FR') + ' km · environ ' + t.duree + ' de conduite' : '';
  }

  /* Points de service du van ("van.points" de voyage.json) : essence, eau, vidange */
  var SERVICES = { essence: ['⛽', 'Essence'], eau: ['💧', 'Eau'], vidange: ['🚽', 'Vidange'] };
  var SOURCES_SERVICE = {
    officiel: 'Annoncé par le lieu ou la mairie', osm: 'Vu sur OpenStreetMap', aconfirmer: '⚠️ À confirmer sur place'
  };
  function servicesVers(id) {
    return ((donnees.van && donnees.van.points) || []).filter(function (p) { return p.vers === id; });
  }
  function nomsServices(p) { return p.types.map(function (s) { return SERVICES[s][0] + ' ' + SERVICES[s][1]; }).join(' · '); }
  function lienService(p) {
    return '<a href="' + esc(lienMaps(p.lat, p.lng)) + '" target="_blank" rel="noopener noreferrer">Ouvrir dans Maps</a>';
  }
  function blocServices(id) {
    var l = servicesVers(id);
    if (!l.length) return '';
    return '<details class="plus-info"><summary>⛽💧🚽 Essence, eau et vidange sur ce trajet (' + l.length + ')</summary><ul class="liste-services">' +
      l.map(function (p) {
        return '<li><b>' + esc(p.nom) + '</b> <span class="petit doux">vers le km ' + p.km + '</span><br>' + nomsServices(p) +
          (p.texte ? '<br><span class="petit">' + esc(p.texte) + '</span>' : '') +
          '<br><span class="petit doux">' + SOURCES_SERVICE[p.source] + ' · </span><span class="petit">' + lienService(p) + '</span></li>';
      }).join('') + '</ul></details>';
  }
  function badgeTrajet(t) {
    var s = t.statut || 'propose';
    return '<span class="badge ' + (CLASSE_TRAJET[s] || 'suggestion') + '">' + esc(STATUTS_TRAJET[s] || s) + '</span>';
  }

  var donnees = null;
  var plan = chargerPlan();
  var carte = null, coucheActivites = null, coucheParcours = null, marqueurs = {};

  /* ---------- Outils ---------- */
  function $(s) { return document.querySelector(s); }
  function esc(t) {
    return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function versDate(iso) { var p = iso.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function versIso(ms) { return new Date(ms).toISOString().slice(0, 10); }
  var fmtCourt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  var fmtLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  var fmtJour = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  function dCourt(ms) { return fmtCourt.format(ms); }
  function dLong(ms) { return fmtLong.format(ms); }
  function dJour(ms) { return fmtJour.format(ms); }
  var fmtJourCourt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', timeZone: 'UTC' });
  function pluriel(n, mot) { return n + ' ' + mot + (Math.abs(n) > 1 ? 's' : ''); }
  function jours(n) { return pluriel(n, 'jour'); }

  function aujourdhui() {
    // ?date=2027-11-02 dans l'adresse permet de simuler un jour du voyage.
    var m = /[?&]date=(\d{4}-\d{2}-\d{2})/.exec(location.search);
    if (m) return versDate(m[1]);
    var d = new Date();
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  }

  function toast(msg) {
    var t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toast.minuterie);
    toast.minuterie = setTimeout(function () { t.hidden = true; }, 2600);
  }

  /* ---------- Réglages du calculateur ---------- */
  function chargerPlan() {
    try {
      var p = JSON.parse(localStorage.getItem(CLE_PLAN));
      if (p && typeof p === 'object') return { debut: p.debut || null, jours: p.jours || {}, activites: p.activites || {}, marges: p.marges || {} };
    } catch (e) { /* stockage indisponible */ }
    return { debut: null, jours: {}, activites: {}, marges: {} };
  }
  function sauverPlan() {
    if (modeProches) return; // lien de suivi : le plan affiché n'est pas celui de ce téléphone
    try { localStorage.setItem(CLE_PLAN, JSON.stringify(plan)); } catch (e) { /* ignoré */ }
    apresSauvegarde();
  }

  function activiteChoisie(a) {
    if (Object.prototype.hasOwnProperty.call(plan.activites, a.id)) return !!plan.activites[a.id];
    return a.statut === 'prevu';
  }
  function joursBase(e) {
    var v = plan.jours[e.id];
    return typeof v === 'number' ? v : (e.jours || 0);
  }

  /* Jours de marge (météo, repos, imprévus) ajoutés à la fin de chaque section (champ "marge" du pays). */
  function margePays(pid) {
    var v = plan.marges[pid];
    if (typeof v === 'number') return v;
    var p = donnees.pays.filter(function (x) { return x.id === pid; })[0];
    return (p && p.marge) || 0;
  }
  /* Jours de rab propres à une étape (après son départ), rangés dans plan.marges sous « rab-<étape> » : ils se synchronisent avec le reste. */
  function cleRab(eid) { return 'rab-' + eid; }
  function rabEtape(eid) { var v = plan.marges[cleRab(eid)]; return typeof v === 'number' ? v : 0; }

  /* Calcule les dates de chaque étape, à la suite, depuis la date de départ.
     La dernière étape d'une section porte la marge de cette section (champs marge et finMarge). */
  function calendrier() {
    var debut = versDate(plan.debut || donnees.voyage.debut);
    var cur = debut;
    var liste = donnees.etapes.map(function (e, i) {
      var acts = (e.activites || []).filter(activiteChoisie);
      var total = joursBase(e) + acts.reduce(function (s, a) { return s + (a.jours || 0); }, 0);
      var r = { etape: e, num: i + 1, arrivee: cur, depart: cur + total * JOUR, total: total, activites: acts };
      cur = r.depart;
      var suiv = donnees.etapes[i + 1], finSection = !suiv || suiv.pays !== e.pays;
      // marge = rab de l'étape + (à la dernière étape d'une section) rab de la section
      r.rab = rabEtape(e.id);
      r.finSection = finSection;
      r.margeSection = finSection ? margePays(e.pays) : 0;
      if (r.rab || finSection) {
        r.marge = r.rab + r.margeSection;
        r.finMarge = cur + r.marge * JOUR;
        cur = r.finMarge;
      }
      return r;
    });
    return { debut: debut, fin: cur, etapes: liste };
  }

  /* Petits drapeaux dessinés : Windows n'affiche pas les emojis de drapeaux (il montre « PE », « BO »…). */
  var DRAPEAUX = {
    perou: '<rect width="3" height="2" fill="#d91023"/><rect x="1" width="1" height="2" fill="#fff"/>',
    bolivie: '<rect width="3" height="2" fill="#007934"/><rect width="3" height="1.333" fill="#f9e300"/><rect width="3" height=".667" fill="#d52b1e"/>',
    chili: '<rect width="3" height="2" fill="#d52b1e"/><rect width="3" height="1" fill="#fff"/><rect width="1" height="1" fill="#0039a6"/><circle cx=".5" cy=".5" r=".2" fill="#fff"/>',
    argentine: '<rect width="3" height="2" fill="#74acdf"/><rect y=".667" width="3" height=".667" fill="#fff"/><circle cx="1.5" cy="1" r=".2" fill="#f6b40e"/>'
  };
  function drapeau(p) {
    var d = DRAPEAUX[p.id];
    if (d) return '<svg class="drapeau" viewBox="0 0 3 2" aria-hidden="true">' + d + '</svg>';
    return '<span aria-hidden="true">' + esc(p.drapeau || '') + '</span>';
  }

  // Texte des notes avec les emojis de drapeaux remplacés par les drapeaux dessinés
  function notes(s) {
    return esc(s).replace(/🇨🇱/g, drapeau({ id: 'chili' })).replace(/🇦🇷/g, drapeau({ id: 'argentine' }))
      .replace(/🇵🇪/g, drapeau({ id: 'perou' })).replace(/🇧🇴/g, drapeau({ id: 'bolivie' }));
  }

  function paysDe(id) {
    for (var i = 0; i < donnees.pays.length; i++) if (donnees.pays[i].id === id) return donnees.pays[i];
    return { id: id, nom: id, drapeau: '', couleur: '#1f5f66' };
  }

  function bilanPays(cal) {
    return donnees.pays.map(function (p) {
      var et = cal.etapes.filter(function (x) { return x.etape.pays === p.id; });
      var marge = et.reduce(function (s, x) { return s + (x.marge || 0); }, 0);
      var total = et.reduce(function (s, x) { return s + x.total; }, 0) + marge;
      var prevus = p.fenetre ? Math.round((versDate(p.fenetre.fin) - versDate(p.fenetre.debut)) / JOUR) + 1 : null;
      var der = et[et.length - 1];
      return {
        pays: p, total: total, marge: marge, prevus: prevus,
        debut: et.length ? et[0].arrivee : null,
        fin: der ? (der.finMarge || der.depart) : null
      };
    });
  }

  function reservationsTriees() {
    return (donnees.reservations || []).slice().sort(function (a, b) {
      return (a.date + (a.heure || '')).localeCompare(b.date + (b.heure || ''));
    });
  }

  function lienDriveSur(url) {
    return typeof url === 'string' && /^https:\/\/(drive|docs)\.google\.com\//.test(url);
  }

  /* ---------- Accueil ---------- */
  function rendreAccueil() {
    var cal = calendrier();
    var auj = aujourdhui();
    var html = blocConflits(cal);

    var evenements = [];
    if (donnees.vols && donnees.vols.aller) evenements.push({ quand: dateVol('aller', cal), heure: '', titre: '✈️ ' + donnees.vols.aller.titre, provisoire: true });
    if (donnees.vols && donnees.vols.retour) evenements.push({ quand: dateVol('retour', cal), heure: '', titre: '✈️ ' + donnees.vols.retour.titre, provisoire: true });
    cal.etapes.forEach(function (x) {
      evenements.push({ quand: x.arrivee, heure: '', titre: 'Arrivée : ' + x.etape.nom, etape: x.etape.id, provisoire: true });
    });
    reservationsTriees().forEach(function (r) {
      evenements.push({ quand: versDate(r.date), heure: r.heure || '', titre: (TYPES[r.type] || TYPES.autre).ico + ' ' + r.titre, resa: r });
    });
    evenements.sort(function (a, b) { return a.quand - b.quand || a.heure.localeCompare(b.heure); });
    var prochain = evenements.filter(function (ev) { return ev.quand > auj; })[0];
    var duJour = evenements.filter(function (ev) { return ev.quand === auj; });

    var dureeTotale = Math.round((cal.fin - cal.debut) / JOUR);
    var depart = dateVol('aller', cal) || cal.debut;
    if (auj < cal.debut) {
      var n = Math.max(0, Math.round((depart - auj) / JOUR));
      html += '<div class="bloc bloc-heros"><p class="surtitre">Avant le départ</p>' +
        '<div class="ligne"><span class="grand-chiffre">' + n + '</span><span>' + (n > 1 ? 'jours avant le départ' : (n === 1 ? 'jour avant le départ' : 'C\'est le jour du départ !')) + '<br><span class="doux petit">✈️ ' + esc(dLong(depart)) + '</span></span></div>' +
        '<p class="doux petit" style="margin:10px 0 0">' + jours(dureeTotale) + ' de voyage · ' + pluriel(cal.etapes.length, 'étape') + ' · ' + donnees.pays.map(drapeau).join(' ') + '</p></div>';
    } else if (auj < cal.fin) {
      var jourVoyage = Math.round((auj - cal.debut) / JOUR) + 1;
      html += '<div class="bloc bloc-heros"><p class="surtitre">En voyage</p><div class="ligne"><span class="grand-chiffre">J' + jourVoyage + '</span>' +
        '<span>sur ' + jours(dureeTotale) + '<br><span class="doux petit">Retour le ' + esc(dLong(cal.fin)) + '</span></span></div>' +
        '<div class="progression"><span style="width:' + Math.round(jourVoyage / dureeTotale * 100) + '%"></span></div></div>';
      var enCours = cal.etapes.filter(function (x) { return auj >= x.arrivee && auj < x.depart; })[0];
      if (enCours) {
        var jourN = Math.round((auj - enCours.arrivee) / JOUR) + 1;
        html += '<div class="bloc"><p class="surtitre">Aujourd\'hui · ' + esc(dJour(auj)) + '</p>' +
          '<div class="ligne"><span class="num">' + enCours.num + '</span><div><h3>' + esc(enCours.etape.nom) + '</h3>' +
          '<p class="doux petit">Jour ' + jourN + ' sur ' + enCours.total + ' · départ le ' + esc(dCourt(enCours.depart)) + '</p></div></div>';
        var ee = enCours.etape, suivante = cal.etapes[enCours.num], points = [];
        // Le fil de la journée : trajet d'arrivée, réservations, hébergement, activités, note, départ du lendemain
        if (auj === enCours.arrivee && ee.trajet) points.push(['<span aria-hidden="true">' + icones(ee.trajet) + '</span>', '<b>Trajet du jour</b><br><span class="doux">' + esc(ee.trajet.resume || nomsModes(ee.trajet)) + '</span>']);
        duJour.filter(function (ev) { return ev.resa; }).forEach(function (ev) {
          points.push(['<span aria-hidden="true">' + (TYPES[ev.resa.type] || TYPES.autre).ico + '</span>', '<b>' + (ev.heure ? esc(ev.heure) + ' · ' : '') + esc(ev.resa.titre) + '</b>' +
            (ev.resa.lieu ? '<br><span class="doux">' + esc(ev.resa.lieu) + '</span>' : '') +
            (lienDriveSur(ev.resa.lienDrive) ? '<br><a href="' + esc(ev.resa.lienDrive) + '" target="_blank" rel="noopener noreferrer">Ouvrir le billet (Drive)</a>' : '')]);
        });
        var hs = heb(ee);
        if (ee.id !== 'sud-lipez') points.push(['🛏️', (hs.nom ? '<b>' + esc(hs.nom) + '</b> ' : '<b>Hébergement</b> ') + badgeHeb(hs.statut) +
          (hs.adresse ? '<br><a href="' + esc(lienMaps(0, 0, hs.nom + ' ' + hs.adresse)) + '" target="_blank" rel="noopener noreferrer">' + esc(hs.adresse) + '</a>' : '') +
          (lienSur(hs.lien) ? '<br><a href="' + esc(hs.lien) + '" target="_blank" rel="noopener noreferrer">Ouvrir la réservation</a>' : '')]);
        if (enCours.activites.length) points.push(['🎟️', '<b>À faire ici</b><br><span class="doux">' + esc(enCours.activites.map(function (a) { return a.nom; }).join(' · ')) + '</span>']);
        if (notesPerso[ee.id]) points.push(['🗒️', '<span class="texte-journal">' + esc(notesPerso[ee.id]) + '</span>']);
        var precedente = cal.etapes[enCours.num - 2];
        if (ee.paysReel && (!precedente || precedente.etape.paysReel !== ee.paysReel) && auj - enCours.arrivee <= JOUR) {
          points.unshift(['🛂', '<b>Vous entrez ' + ({ argentine: 'en Argentine', chili: 'au Chili', bolivie: 'en Bolivie', perou: 'au Pérou' }[ee.paysReel] || '') + '</b><br>' +
            '<a href="#pays" data-pays-ouvrir="' + esc(ee.paysReel) + '">Monnaie, heure, prises, urgences : voir la fiche pays</a>']);
        }
        var mto = ligneMeteo(ee);
        if (mto) points.push(mto);
        if (suivante && auj + JOUR === enCours.depart && !enCours.marge) {
          var td = suivante.etape.trajet;
          points.push(['🧳', '<b>Demain : départ pour ' + esc(suivante.etape.nom) + '</b>' + (td ? '<br><span class="doux">' + esc(td.resume || nomsModes(td)) + '</span>' : '')]);
        }
        html += '<ul class="fil-jour">' + points.map(function (pt) { return '<li><span class="fil-ico">' + pt[0] + '</span><span class="petit">' + pt[1] + '</span></li>'; }).join('') + '</ul>';
        if (suivante) {
          var ts = suivante.etape.trajet;
          html += '<p class="ensuite petit"><b>Ensuite</b> · ' + (ts ? '<span aria-hidden="true">' + icones(ts) + '</span> ' : '') + esc(suivante.etape.nom) +
            ' <span class="doux">le ' + esc(dJour(suivante.arrivee)) + '</span></p>';
        }
        var iti = suivante && lienItineraire(ee, suivante.etape);
        html += '<div class="boutons"><button class="bouton plein" data-fiche="' + esc(ee.id) + '">Voir la fiche</button>' +
          '<a class="bouton" href="' + esc(lienMaps(ee.lat, ee.lng)) + '" target="_blank" rel="noopener noreferrer">Ouvrir dans Maps</a>' +
          (iti ? '<a class="bouton" href="' + esc(iti) + '" target="_blank" rel="noopener noreferrer">Trajet vers ' + esc(suivante.etape.nom) + '</a>' : '') + '</div>' +
          blocRecalage(enCours, auj) + '</div>';
        chargerMeteo(ee, function () { if (vueCourante() === 'accueil') rafraichir(); });
      } else {
        var enMarge = cal.etapes.filter(function (x) { return x.marge && auj >= x.depart && auj < x.finMarge; })[0];
        if (enMarge) {
          html += '<div class="bloc"><p class="surtitre">Aujourd\'hui · ' + esc(dJour(auj)) + '</p>' +
            '<h3>⏳ Jour de marge</h3><p class="doux petit">Après ' + esc(enMarge.etape.nom) + ' · ' + esc(paysDe(enMarge.etape.pays).nom) +
            ' · jusqu\'au ' + esc(dCourt(enMarge.finMarge)) + '</p>' +
            '<p class="petit" style="margin:8px 0 0">Il reste <b>' + jours(Math.round((enMarge.finMarge - auj) / JOUR)) + '</b> de marge, aujourd\'hui compris.</p>' +
            '<div class="boutons">' + (enMarge.finMarge - auj > JOUR ? '<button type="button" class="bouton plein" data-recaler="repartir">Repartir demain</button>' : '') +
            '<button type="button" class="bouton" data-recaler="plus">Ajouter un jour de marge</button></div></div>';
        }
      }
    } else {
      html += '<div class="bloc"><p class="surtitre">Voyage terminé</p><h3>Bon retour !</h3></div>';
    }

    if (prochain) {
      html += '<div class="bloc"><p class="surtitre">Prochain événement</p>' +
        '<h3>' + esc(prochain.titre) + '</h3>' +
        '<p class="doux">' + esc(dLong(prochain.quand)) + (prochain.heure ? ' à ' + esc(prochain.heure) : '') +
        (prochain.provisoire && donnees.voyage.datesProvisoires ? ' <span class="badge option">date provisoire</span>' : '') + '</p>';
      if (prochain.resa) html += detailsResa(prochain.resa);
      if (prochain.etape) html += '<div class="boutons"><button class="bouton" data-fiche="' + esc(prochain.etape) + '">Voir l\'étape</button></div>';
      html += '</div>';
    }

    // Les prochaines choses à faire, cochables directement
    var priorites = prioritesAFaire(3);
    if (priorites.length) {
      html += '<div class="bloc"><div class="ligne entre"><p class="surtitre">À faire en priorité</p><a class="petit lien-discret" href="#afaire">Tout voir ›</a></div>' +
        priorites.map(caseAFaire).join('') + '</div>';
    }

    // Raccourcis
    var aDecider = nbPropositionsADecider();
    function raccourci(lien, ico, titre, sous, jauge) {
      return '<a class="raccourci" href="' + lien + '"><span class="ico" aria-hidden="true">' + ico + '</span><b>' + esc(titre) + '</b><span class="doux">' + esc(sous) + '</span>' +
        (jauge == null ? '' : '<span class="jauge"><span style="width:' + Math.round(jauge * 100) + '%"></span></span>') + '</a>';
    }
    var txtResas = (donnees.reservations || []).length ? pluriel(donnees.reservations.length, 'réservation') : 'Aucune pour l\'instant';
    if (auj >= cal.debut && auj < cal.fin) {
      // Pendant le voyage : ce qui sert tous les jours
      var depJour = depenses.filter(function (d) { return d.date === versIso(auj); }).reduce(function (t, d) { return t + d.eur; }, 0);
      html += '<div class="raccourcis">' +
        raccourci('#depenses', '🧾', 'Noter une dépense', depJour ? eurosPrecis(depJour) + ' aujourd\'hui' : 'Rien noté aujourd\'hui') +
        raccourci('#devises', '💱', 'Convertisseur', '1 € = ' + fmtNombre.format(tauxDe(DEVISES[taux.devise] ? taux.devise : 'ARS')) + ' ' + (DEVISES[taux.devise] ? taux.devise : 'ARS')) +
        raccourci('#journal', '📓', 'Journal', journal[versIso(auj)] ? 'Page du jour écrite ✓' : 'Écrire la page du jour') +
        raccourci('#resas', '🎫', 'Réservations', txtResas) + '</div>';
    } else {
      var lf = listeAFaire(), nf = lf.filter(function (a) { return a.coche; }).length;
      var sac = listeBagages().reduce(function (t, c) { return t.concat(c.items); }, []), ns = sac.filter(function (i) { return bagages.coches[i.id]; }).length;
      html += '<div class="raccourcis">' +
        raccourci('#afaire', '✅', 'À faire', nf + ' sur ' + lf.length + ' faits', nf / Math.max(1, lf.length)) +
        raccourci('#bagages', '🎒', 'Bagages', ns + ' sur ' + sac.length + ' dans le sac', ns / Math.max(1, sac.length)) +
        raccourci('#propositions', '💡', 'Propositions', aDecider ? pluriel(aDecider, 'idée') + ' à décider' : 'Tout est décidé') +
        raccourci('#conseils', '🧭', 'Conseils', pluriel((donnees.conseils || []).length, 'fiche')) + '</div>';
    }

    var total = dureeTotale;
    html += '<div class="bloc"><p class="surtitre">Le voyage en bref</p>' +
      '<p>' + esc(dCourt(cal.debut)) + ' → ' + esc(dCourt(cal.fin)) + ' · <b>' + jours(total) + '</b> · ' + pluriel(cal.etapes.length, 'étape') + '</p>' +
      frise(cal, auj) +
      bilanPays(cal).map(lignePays).join('') +
      (function () { var b = calculBudget(); return '<p style="margin:14px 0 0">💶 Budget estimé : <b>' + euros(b.total[0]) + ' à ' + euros(b.total[1]) + '</b> par personne</p>'; })() +
      '<div class="boutons"><a class="bouton plein" href="#planifier">Ajuster les dates</a><a class="bouton" href="#budget">Voir le budget</a></div></div>';

    if (donnees.voyage.datesProvisoires) {
      html += '<p class="doux petit">Les dates sont provisoires : elles sont calculées à partir de la durée de chaque étape. Réglez-les dans l\'onglet « Dates ».</p>';
    }
    $('#accueil').innerHTML = html;
  }

  /* Frise du voyage : une bande par section, large selon sa durée, avec un repère « aujourd'hui » pendant le voyage. */
  function frise(cal, auj) {
    var duree = cal.fin - cal.debut;
    if (duree <= 0) return '';
    var segments = bilanPays(cal).filter(function (b) { return b.total; }).map(function (b) {
      return '<a href="#etapes" data-aller-section="' + esc(b.pays.id) + '" style="flex:' + b.total + ';background:' + esc(b.pays.couleur) + '" title="' + esc(b.pays.nom + ' : ' + jours(b.total)) + '">' +
        '<span class="sr-only">' + esc(b.pays.nom + ' : ' + jours(b.total)) + '</span></a>';
    }).join('');
    var repere = (auj >= cal.debut && auj < cal.fin)
      ? '<i class="frise-auj" style="left:' + ((auj - cal.debut) / duree * 100).toFixed(1) + '%" aria-hidden="true"></i>' : '';
    return '<div class="frise">' + segments + repere + '</div>' +
      '<div class="ligne entre petit doux frise-dates"><span>' + esc(dCourt(cal.debut)) + '</span><span>' + esc(dCourt(cal.fin)) + '</span></div>';
  }

  function lienMaps(lat, lng, texte) {
    return 'https://www.google.com/maps/search/?api=1&query=' + (texte ? encodeURIComponent(texte) : lat + ',' + lng);
  }

  /* Itinéraire routier d'une étape à la suivante dans Maps (pas pour les vols ni les bateaux). */
  function lienItineraire(a, b) {
    var modes = (b.trajet && b.trajet.modes) || [];
    if (!modes.length || modes[0] === 'vol' || modes[0] === 'bateau' || (a.lat === b.lat && a.lng === b.lng)) return null;
    var mode = modes[0] === 'marche' ? 'walking' : (modes[0] === 'velo' ? 'bicycling' : 'driving');
    return 'https://www.google.com/maps/dir/?api=1&origin=' + a.lat + ',' + a.lng + '&destination=' + b.lat + ',' + b.lng + '&travelmode=' + mode;
  }
  function distanceKm(a, b) {
    var r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 12742 * Math.asin(Math.sqrt(h));
  }

  /* ---------- Météo de l'étape (Open-Meteo, gratuit et sans compte ; seules les coordonnées de l'étape sont envoyées) ---------- */
  var CLE_METEO = 'voyage-meteo-v1';
  var meteo = (function () { try { return JSON.parse(localStorage.getItem(CLE_METEO)) || {}; } catch (e) { return {}; } })();
  var meteoEnCours = {}, meteoOuverte = false;
  var CIEL = [[0, '☀️', 'Ciel dégagé'], [1, '🌤️', 'Peu nuageux'], [2, '⛅', 'Éclaircies'], [3, '☁️', 'Couvert'], [48, '🌫️', 'Brouillard'], [57, '🌦️', 'Bruine'],
    [67, '🌧️', 'Pluie'], [77, '🌨️', 'Neige'], [82, '🌧️', 'Averses'], [86, '🌨️', 'Averses de neige'], [99, '⛈️', 'Orage']];
  function ciel(code) {
    for (var i = 0; i < CIEL.length; i++) if (code <= CIEL[i][0]) return CIEL[i];
    return [0, '🌡️', ''];
  }
  function chargerMeteo(e, puis) {
    var m = meteo[e.id];
    if ((m && Date.now() - m.t < 3 * 3600000) || meteoEnCours[e.id] || !navigator.onLine) return;
    meteoEnCours[e.id] = true;
    fetch('https://api.open-meteo.com/v1/forecast?latitude=' + e.lat + '&longitude=' + e.lng +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,sunrise,sunset&timezone=auto&forecast_days=5')
      .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
      .then(function (d) {
        if (!d || !d.daily || !d.daily.time) throw new Error();
        meteo[e.id] = { t: Date.now(), d: d.daily };
        // Ne garder que les étapes consultées récemment
        Object.keys(meteo).sort(function (a, b) { return meteo[b].t - meteo[a].t; }).slice(8).forEach(function (k) { delete meteo[k]; });
        try { localStorage.setItem(CLE_METEO, JSON.stringify(meteo)); } catch (err) { /* ignoré */ }
        delete meteoEnCours[e.id];
        puis();
      }).catch(function () { meteoEnCours[e.id] = 'echec'; });
  }
  function ageMeteo(m) {
    var h = Math.round((Date.now() - m.t) / 3600000);
    return h < 1 ? 'à l\'instant' : (h < 24 ? 'il y a ' + h + ' h' : 'il y a ' + pluriel(Math.round(h / 24), 'jour'));
  }
  /* Prévisions à 5 jours dans la fiche d'une étape */
  function blocMeteo(e) {
    var m = meteo[e.id];
    if (!m) return '<p class="petit doux">' + (navigator.onLine && meteoEnCours[e.id] !== 'echec' ? 'Chargement de la météo…' : 'Météo indisponible sans réseau.') + '</p>';
    var d = m.d;
    return '<div class="meteo">' + d.time.map(function (jour, i) {
      var c = ciel(d.weather_code[i]);
      return '<div class="meteo-jour"><span class="petit doux">' + esc(i === 0 ? 'Auj.' : fmtJourCourt.format(versDate(jour))) + '</span>' +
        '<span class="meteo-ico" title="' + esc(c[2]) + '"><span aria-hidden="true">' + c[1] + '</span><span class="sr-only">' + esc(c[2]) + '</span></span>' +
        '<b>' + Math.round(d.temperature_2m_max[i]) + '°</b><span class="doux">' + Math.round(d.temperature_2m_min[i]) + '°</span>' +
        '<span class="petit doux">💧' + (d.precipitation_probability_max[i] == null ? '–' : d.precipitation_probability_max[i] + ' %') + '</span>' +
        '<span class="petit doux">💨' + Math.round(d.wind_speed_10m_max[i]) + '</span></div>';
    }).join('') + '</div>' +
      '<p class="petit doux" style="margin:8px 0 0">🌅 Lever ' + esc(String(d.sunrise[0]).slice(11, 16)) + ' · 🌇 coucher ' + esc(String(d.sunset[0]).slice(11, 16)) +
      ' (heure locale) · vent en km/h · mis à jour ' + esc(ageMeteo(m)) + '</p>';
  }
  /* Une ligne pour le bloc « Aujourd'hui » de l'accueil */
  function ligneMeteo(e) {
    var m = meteo[e.id];
    if (!m || Date.now() - m.t > 36 * 3600000) return null;
    var d = m.d, c = ciel(d.weather_code[0]);
    return ['<span aria-hidden="true">' + c[1] + '</span>', '<b>' + esc(c[2]) + ' · ' + Math.round(d.temperature_2m_min[0]) + '° à ' + Math.round(d.temperature_2m_max[0]) + '°</b>' +
      '<br><span class="doux">Vent jusqu\'à ' + Math.round(d.wind_speed_10m_max[0]) + ' km/h · lever ' + esc(String(d.sunrise[0]).slice(11, 16)) + ', coucher ' + esc(String(d.sunset[0]).slice(11, 16)) + '</span>'];
  }

  function lignePays(b) {
    var depasse = b.prevus != null && b.total > b.prevus;
    var badge = b.prevus == null ? '' : (depasse
      ? '<span class="badge alerte">+' + jours(b.total - b.prevus) + '</span>'
      : '<span class="badge ok">' + (b.prevus - b.total === 0 ? 'pile' : 'reste ' + jours(b.prevus - b.total)) + '</span>');
    var pct = b.prevus ? Math.min(100, Math.round(b.total / b.prevus * 100)) : 0;
    return '<div style="margin-top:10px"><div class="ligne entre"><span><b>' + drapeau(b.pays) + ' ' + esc(b.pays.nom) + '</b> · ' + jours(b.total) +
      (b.prevus != null ? ' <span class="doux">/ ' + b.prevus + ' prévus</span>' : '') + '</span>' + badge + '</div>' +
      (b.prevus ? '<div class="jauge' + (depasse ? ' depasse' : '') + '"><span style="width:' + pct + '%"></span></div>' : '') + '</div>';
  }

  /* D'où viennent les jours de rab après une étape : ceux de l'étape et/ou ceux de fin de section */
  function detailMarge(x) {
    var nom = paysDe(x.etape.pays).nom;
    if (x.rab && x.margeSection) return jours(x.rab) + ' pour ' + x.etape.nom + ' + ' + jours(x.margeSection) + ' de fin de section ' + nom;
    if (x.rab) return 'Rab de ' + x.etape.nom + ' · météo, repos, imprévus';
    return 'Rab de fin de section ' + nom + ' · météo, repos, imprévus';
  }

  /* ---------- Étapes ---------- */
  function rendreEtapes() {
    var cal = calendrier();
    // Puces pour sauter directement à une section
    var auj = aujourdhui();
    var enVoyage = auj >= cal.debut && auj < cal.fin;
    var html = '<div class="barre-sections"><div class="defile" role="group" aria-label="Aller à une section">' +
      (enVoyage ? '<button type="button" class="puce puce-auj" data-section="aujourdhui">📍 Aujourd\'hui</button>' : '') +
      donnees.pays.map(function (p) {
        return '<button type="button" class="puce" data-section="' + esc(p.id) + '">' + drapeau(p) + ' ' + esc(p.nom) + '</button>';
      }).join('') + '</div></div>';
    html += carteVol('aller', cal);
    donnees.pays.forEach(function (p) {
      var et = cal.etapes.filter(function (x) { return x.etape.pays === p.id; });
      if (!et.length) return;
      var b = bilanPays(cal).filter(function (y) { return y.pays.id === p.id; })[0];
      html += '<div class="pays-titre" id="section-' + esc(p.id) + '" data-section-titre="' + esc(p.id) + '"><h3>' + drapeau(p) + ' ' + esc(p.nom) + '</h3><span class="doux petit">' +
        esc(dCourt(b.debut)) + ' → ' + esc(dCourt(b.fin)) + ' · ' + jours(b.total) + '</span></div>';
      et.forEach(function (x) {
        var h = x.etape.hebergement, t = x.etape.trajet;
        // Texte cherchable : nom, section, notes, hébergement, trajet, toutes les activités (même non cochées)
        var maNote = notesPerso[x.etape.id];
        var cherchable = [x.etape.nom, p.nom, NOMS_PAYS_REEL[x.etape.paysReel], x.etape.notes, maNote, heb(x.etape).nom, t && t.resume, t && nomsModes(t)]
          .concat((x.etape.activites || []).map(function (a) { return a.nom + ' ' + (a.description || ''); })).join(' ');
        var fin = x.finMarge || x.depart;
        var etat = !enVoyage ? '' : (auj >= fin ? ' passee' : (auj >= x.arrivee ? ' en-cours' : ''));
        html += '<div class="groupe-etape' + etat + '"' + (etat === ' en-cours' ? ' id="section-aujourdhui"' : '') + ' data-pays="' + esc(p.id) + '" data-recherche="' + esc(normaliser(cherchable)) + '">';
        if (t) {
          html += '<button class="trajet" data-fiche="' + esc(x.etape.id) + '" aria-label="Trajet vers ' + esc(x.etape.nom) + '">' +
            '<span class="trajet-ico" aria-hidden="true">' + icones(t) + '</span>' +
            '<span class="trajet-texte">' + (t.km ? '<b>' + esc(dureeTrajet(t)) + '</b><br>' : '') + esc(t.resume || nomsModes(t)) + '</span>' + badgeTrajet(t) + '</button>';
        }
        html += '<button class="etape-carte" data-fiche="' + esc(x.etape.id) + '">' +
          '<span class="num" style="background:' + esc(p.couleur) + '">' + x.num + '</span>' +
          '<span class="etape-corps"><h4>' + esc(x.etape.nom) + (etat === ' en-cours' ? ' <span class="badge ok">Vous êtes ici</span>' : '') + '</h4>' +
          '<p class="petit">' + esc(dJour(x.arrivee)) + ' → ' + esc(dJour(x.depart)) + ' · <b>' + jours(x.total) + '</b>' +
          (fixes[x.etape.id] && !modeProches ? (versDate(fixes[x.etape.id].date) === x.arrivee ? ' <span class="badge ok">🔒 date fixée</span>' : ' <span class="badge alerte">🔒 date ratée</span>') : '') + '</p>' +
          (x.etape.id === 'sud-lipez' || modeProches ? '' : '<p class="petit doux">🛏️ ' + (heb(x.etape).nom ? esc(heb(x.etape).nom) : 'Hébergement') + ' ' + badgeHeb(heb(x.etape).statut) + '</p>') +
          (x.activites.length ? '<p class="petit doux">' + esc(x.activites.map(function (a) { return a.nom; }).join(' · ')) + '</p>' : '') +
          (x.etape.notes ? '<p class="petit doux">📝 ' + notes(x.etape.notes) + '</p>' : '') +
          (maNote ? '<p class="petit note-apercu">🗒️ ' + esc(maNote.length > 90 ? maNote.slice(0, 90) + '…' : maNote) + '</p>' : '') +
          '</span><span class="chevron" aria-hidden="true">›</span></button>';
        if (x.marge) {
          html += '<div class="marge-ligne">⏳ <b>' + jours(x.marge) + ' de rab</b> · ' + esc(dJour(x.depart)) + ' → ' + esc(dJour(x.finMarge)) +
            '<br><span class="doux">' + esc(detailMarge(x)) + '</span></div>';
        }
        html += '</div>';
      });
    });
    html += carteVol('retour', cal);
    html += '<div class="bloc vide" id="aucun-resultat" hidden><p style="font-size:2rem;margin:0">🔍</p><h3>Aucune étape trouvée</h3><p class="doux">Essayez un autre mot : une ville, une activité, un trek…</p></div>';
    $('#liste-etapes').innerHTML = html;
    filtrerEtapes();
  }

  /* Date du vol international : la veille du début pour l'aller (décalage), le dernier jour pour le retour */
  function dateVol(k, cal) {
    var v = (donnees.vols || {})[k];
    if (!v) return null;
    return k === 'aller' ? cal.debut + (v.decalage || 0) * JOUR : cal.fin + (v.decalage || 0) * JOUR;
  }
  function carteVol(k, cal) {
    var v = (donnees.vols || {})[k];
    if (!v) return '';
    var date = dateVol(k, cal);
    return '<div class="groupe-etape" data-pays="vols" data-recherche="' + esc(normaliser(v.titre + ' vol avion france ' + (v.details || ''))) + '">' +
      '<div class="vol-carte"><span class="ico" aria-hidden="true">✈</span><div><p class="surtitre" style="margin:0">' + (k === 'aller' ? 'Départ' : 'Retour') + '</p>' +
      '<h4>' + esc(v.titre) + '</h4><p class="petit">' + esc(dLong(date)) + '</p>' +
      (v.duree ? '<p class="petit doux">' + esc(v.duree) + '</p>' : '') +
      (v.details ? '<details class="plus-info"><summary>Conseils pour ce vol</summary><p class="petit doux">' + esc(v.details) + '</p></details>' : '') + '</div></div></div>';
  }

  /* ---------- Recherche dans les étapes ---------- */
  function normaliser(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  }
  function filtrerEtapes() {
    var champ = $('#recherche-etapes');
    var q = normaliser(champ ? champ.value : '').trim();
    var mots = q ? q.split(/\s+/) : [];
    var groupes = document.querySelectorAll('#liste-etapes .groupe-etape');
    var visibles = {}, n = 0;
    groupes.forEach(function (g) {
      var texte = g.getAttribute('data-recherche');
      var ok = mots.every(function (m) { return texte.indexOf(m) >= 0; });
      g.hidden = !ok;
      if (ok) { n++; visibles[g.getAttribute('data-pays')] = true; }
    });
    document.querySelectorAll('#liste-etapes [data-section-titre]').forEach(function (t) {
      t.hidden = !visibles[t.getAttribute('data-section-titre')];
    });
    var barre = document.querySelector('#liste-etapes .barre-sections');
    if (barre) barre.hidden = !!q;
    var vide = $('#aucun-resultat');
    if (vide) vide.hidden = !q || n > 0;
    $('#resultat-recherche').textContent = q ? (n ? pluriel(n, 'étape') + ' ' + (n > 1 ? 'trouvées' : 'trouvée') : '') : '';
  }
  function basculerRecherche(ouvrir) {
    var zone = $('#zone-recherche'), bouton = $('#bouton-recherche'), champ = $('#recherche-etapes');
    if (ouvrir === undefined) ouvrir = zone.hidden;
    zone.hidden = !ouvrir;
    bouton.setAttribute('aria-expanded', String(ouvrir));
    bouton.setAttribute('aria-label', ouvrir ? 'Fermer la recherche' : 'Rechercher une étape');
    if (ouvrir) champ.focus();
    else { champ.value = ''; filtrerEtapes(); bouton.focus(); }
  }

  /* ---------- Fiche d'une étape ---------- */
  var ficheOuverte = null, ongletFiche = 'programme';
  function choisirOngletFiche(o, focus) {
    var d = $('#fiche');
    ongletFiche = o;
    d.querySelectorAll('[data-onglet-fiche]').forEach(function (b) {
      var oui = b.getAttribute('data-onglet-fiche') === o;
      b.setAttribute('aria-selected', String(oui)); b.tabIndex = oui ? 0 : -1;
      if (oui && focus) b.focus();
    });
    d.querySelectorAll('[data-panneau]').forEach(function (p) { p.hidden = p.getAttribute('data-panneau') !== o; });
    d.scrollTop = 0;
  }
  var ORDRE_STATUT = { prevu: 0, option: 1, suggestion: 2 };
  function ouvrirFiche(id, garderPosition) {
    var cal = calendrier();
    var x = cal.etapes.filter(function (y) { return y.etape.id === id; })[0];
    if (!x) return;
    var e = x.etape, p = paysDe(e.pays), h = e.hebergement;
    var resas = reservationsTriees().filter(function (r) { return r.etape === id; });
    var onglets = [['programme', 'Programme'], ['infos', 'Infos']];
    if (!modeProches) onglets.push(['organiser', 'Organiser']);
    if (!onglets.some(function (o) { return o[0] === ongletFiche; })) ongletFiche = 'programme';

    // En-tête fixe : étape, dates, et les onglets de la fiche
    var html = '<div class="fiche-haut"><div class="fiche-poignee" aria-hidden="true"></div>' +
      '<div class="fiche-tete"><span class="num" style="background:' + esc(p.couleur) + '">' + x.num + '</span>' +
      '<div class="fiche-titres"><p class="surtitre">' + drapeau(p) + ' ' + esc(p.nom) + '</p><h2 id="fiche-titre">' + esc(e.nom) + '</h2>' +
      '<p class="fiche-dates">' + esc(dJour(x.arrivee)) + ' → ' + esc(dJour(x.depart)) + ' · <b>' + jours(x.total) + '</b>' +
      (x.marge ? ' <span class="badge rab">+' + jours(x.marge) + ' de rab</span>' : '') + '</p></div>' +
      '<button class="fermer" data-fermer aria-label="Fermer">×</button></div>' +
      '<div class="onglets-fiche" role="tablist" aria-label="Parties de la fiche">' + onglets.map(function (o) {
        var oui = o[0] === ongletFiche;
        return '<button type="button" role="tab" id="of-' + o[0] + '" aria-controls="pf-' + o[0] + '" data-onglet-fiche="' + o[0] + '" aria-selected="' + oui + '"' + (oui ? '' : ' tabindex="-1"') + '>' + o[1] + '</button>';
      }).join('') + '</div></div>';

    function panneau(o, contenu) {
      return '<div class="panneau-fiche" role="tabpanel" id="pf-' + o + '" aria-labelledby="of-' + o + '" data-panneau="' + o + '"' + (o === ongletFiche ? '' : ' hidden') + '>' + contenu + '</div>';
    }
    html += panneau('programme', panneauProgramme(x));
    html += panneau('infos', panneauInfos(x, cal, resas));
    if (!modeProches) html += panneau('organiser', panneauOrganiser(x));

    // Passer d'une étape à l'autre sans refermer la fiche (on reste sur le même onglet)
    var avant = cal.etapes[x.num - 2], apres = cal.etapes[x.num];
    html += '<div class="fiche-nav">' +
      (avant ? '<button class="bouton" data-fiche="' + esc(avant.etape.id) + '"><span aria-hidden="true">‹</span><span class="fiche-nav-nom">' + esc(avant.etape.nom) + '</span></button>' : '<span></span>') +
      (apres ? '<button class="bouton" data-fiche="' + esc(apres.etape.id) + '"><span class="fiche-nav-nom">' + esc(apres.etape.nom) + '</span><span aria-hidden="true">›</span></button>' : '<span></span>') +
      '</div>';

    var d = $('#fiche');
    var position = garderPosition ? d.scrollTop : 0;
    $('#fiche-contenu').innerHTML = html;
    $('#fiche-contenu').style.setProperty('--c', p.couleur || 'var(--primaire)');
    ficheOuverte = id;
    if (!d.open) { if (d.showModal) d.showModal(); else d.setAttribute('open', ''); }
    d.scrollTop = position;
  }

  /* Onglet « Infos » : ce qu'on consulte sur place */
  function panneauInfos(x, cal, resas) {
    var e = x.etape, h = e.hebergement, html;
    html = '<div class="infos">' +
      (e.altitude ? '<div class="info"><b>Altitude</b>' + e.altitude.toLocaleString('fr-FR') + ' m</div>' : '') +
      '<div class="info"><b>Hébergement</b>' + (e.id === 'sud-lipez' ? 'Compris dans le circuit' : esc(heb(e).nom || statutHeb(heb(e).statut)[1])) + '</div>' +
      (e.paysReel ? '<a class="info info-lien" href="#pays" data-fermer data-pays-ouvrir="' + esc(e.paysReel) + '"><b>Fiche pays</b>' + drapeau({ id: e.paysReel }) + ' ' + esc(NOMS_PAYS_REEL[e.paysReel] || '') + ' ›</a>' : '') +
      '</div>';
    if (h && h.notes) html += '<p class="petit doux">' + esc(h.notes) + '</p>';
    if (e.notes) html += '<p>📝 ' + notes(e.notes) + '</p>';
    if (e.trajet) {
      var t = e.trajet, prec = x.num > 1 ? cal.etapes[x.num - 2].etape.nom : null;
      html += '<h3>Pour venir' + (prec ? ' depuis ' + esc(prec) : '') + '</h3>' +
        '<div class="info"><div class="ligne entre"><span><span aria-hidden="true">' + icones(t) + '</span> <strong>' + esc(nomsModes(t)) + '</strong></span>' + badgeTrajet(t) + '</div>' +
        (t.km ? '<p style="margin:6px 0 0"><b>' + esc(dureeTrajet(t)) + '</b></p>' : '') +
        '<p style="margin:6px 0 0">' + esc(t.resume || '') + '</p>' +
        (t.details ? '<p class="petit doux" style="margin:4px 0 0">' + esc(t.details) + '</p>' : '') +
        (function () {
          var l = x.num > 1 && lienItineraire(cal.etapes[x.num - 2].etape, e);
          return l ? '<p class="petit" style="margin:8px 0 0"><a href="' + esc(l) + '" target="_blank" rel="noopener noreferrer">Voir le trajet dans Maps</a></p>' : '';
        })() + '</div>' + blocServices(e.id);
    }
    html += '<details class="plus-info" id="meteo-fiche"' + (meteoOuverte ? ' open' : '') + '><summary>🌤️ Météo sur place (5 jours)</summary><div id="meteo-contenu">' + (meteoOuverte ? blocMeteo(e) : '') + '</div></details>';
    if (meteoOuverte) chargerMeteo(e, majMeteoFiche);
    if (resas.length) html += '<h3>Réservations</h3>' + resas.map(carteResa).join('');
    if (!modeProches) {
      html += '<h3><label for="note-etape">Mes notes</label></h3>' +
        '<textarea class="note-etape" id="note-etape" data-note="' + esc(e.id) + '" rows="3" placeholder="Adresses, bons plans, choses à ne pas oublier…">' + esc(notesPerso[e.id] || '') + '</textarea>' +
        '<p class="petit doux" style="margin:4px 0 0">Enregistré automatiquement.</p>';
    }
    html += '<div class="boutons"><button class="bouton plein" data-carte="' + esc(e.id) + '">Voir sur la carte</button>' +
      '<a class="bouton" href="' + esc(lienMaps(e.lat, e.lng)) + '" target="_blank" rel="noopener noreferrer">Ouvrir dans Maps</a></div>';
    return html;
  }

  /* Onglet « Organiser » : hébergement, date imposée, texte de l'étape */
  function panneauOrganiser(x) {
    var e = x.etape, html = '';
    if (e.id !== 'sud-lipez') html += formulaireHeb(e);
    html += blocFixe(x);
    html += formulaireEtape(e);
    html += '<p class="petit doux" style="margin-top:16px">Pour voir et régler toutes les étapes d\'un coup : <a href="#planifier" data-fermer data-plan-ouvrir="' + esc(e.pays) + '">onglet Dates</a>.</p>';
    return html;
  }
  function majMeteoFiche() {
    var zone = $('#meteo-contenu');
    var e = ficheOuverte && donnees.etapes.filter(function (y) { return y.id === ficheOuverte; })[0];
    if (zone && e) zone.innerHTML = blocMeteo(e);
  }
  function fermerFiche() {
    ficheOuverte = null;
    var d = $('#fiche');
    if (d.open) { if (d.close) d.close(); else d.removeAttribute('open'); }
  }

  /* ---------- Calculateur de dates ---------- */
  var sectionsOuvertes = {};
  function rendrePlanificateur() {
    var cal = calendrier();
    var total = Math.round((cal.fin - cal.debut) / JOUR);
    var html = blocConflits(cal) + '<div class="bloc resume-plan">' +
      '<label class="champ">Date de départ<input type="date" id="plan-debut" value="' + esc(versIso(cal.debut)) + '"></label>' +
      '<p style="margin:10px 0 0">Fin : <b>' + esc(dLong(cal.fin)) + '</b> · ' + jours(total) + '</p>' +
      bilanPays(cal).map(lignePays).join('') + '</div>';

    html += '<div class="boutons" style="margin:0 0 12px"><a class="bouton" href="#calendrier">🗓️ Voir le calendrier</a></div>';
    html += '<p class="doux petit">Touchez une section pour la déplier. Les « jours de base » couvrent l\'arrivée, la visite et le repos ; chaque activité cochée ajoute sa durée. Vos réglages restent sur ce téléphone.</p>';

    var bilans = bilanPays(cal);
    cal.etapes.forEach(function (x, i) {
      var e = x.etape, p = paysDe(e.pays);
      // Ouverture d'une section repliable au début de chaque pays
      if (i === 0 || cal.etapes[i - 1].etape.pays !== e.pays) {
        var b = bilans.filter(function (y) { return y.pays.id === p.id; })[0];
        var depasse = b.prevus != null && b.total > b.prevus;
        html += '<details class="deroulant" data-plan-section="' + esc(p.id) + '"' + (sectionsOuvertes[p.id] ? ' open' : '') + '>' +
          '<summary><span class="ico-rond" aria-hidden="true">' + drapeau(p) + '</span><span><span class="titre-d">' + esc(p.nom) + '</span>' +
          '<span class="sous-d">' + esc(dCourt(b.debut)) + ' → ' + esc(dCourt(b.fin)) + ' · ' + jours(b.total) +
          (b.prevus != null ? ' / ' + b.prevus + ' prévus' : '') + '</span></span>' +
          (b.prevus != null ? '<span class="badge ' + (depasse ? 'alerte' : 'ok') + '">' + (depasse ? '+' + (b.total - b.prevus) + ' j' : (b.prevus - b.total ? '−' + (b.prevus - b.total) + ' j' : 'pile')) + '</span>' : '') +
          '</summary><div class="corps">';
      }
      html += '<div class="plan-etape"><div class="plan-etape-tete"><span class="num" style="background:' + esc(p.couleur) + '">' + x.num + '</span>' +
        '<div><h4>' + esc(e.nom) + '</h4><p class="petit doux" style="margin:0">' + esc(dJour(x.arrivee)) + ' → ' + esc(dJour(x.depart)) + ' · <b>' + jours(x.total) + '</b></p></div></div>' +
        '<div class="base"><span class="petit">Jours de base</span><span class="compteur">' +
        '<button type="button" data-moins="' + esc(e.id) + '" aria-label="Un jour de moins à ' + esc(e.nom) + '">−</button>' +
        '<output aria-live="polite">' + joursBase(e) + '</output>' +
        '<button type="button" data-plus="' + esc(e.id) + '" aria-label="Un jour de plus à ' + esc(e.nom) + '">+</button></span></div>' +
        compteurRab(e, 'Jours de rab après l\'étape');
      (e.activites || []).forEach(function (a) {
        html += '<label class="case"><input type="checkbox" data-act="' + esc(a.id) + '"' + (activiteChoisie(a) ? ' checked' : '') + '>' +
          '<span>' + esc(a.nom) + ' <span class="badge ' + esc(a.statut) + '">' + esc(STATUTS[a.statut] || a.statut) + '</span></span>' +
          '<span class="duree">' + (a.jours ? '+' + a.jours + ' j' : 'inclus') + '</span></label>';
      });
      html += '</div>';
      if (x.marge !== undefined) {
        var pm = paysDe(e.pays);
        html += '<div class="plan-marge"><div class="base" style="margin:0"><span><b>⏳ Rab de fin de section ' + esc(pm.nom) + '</b><br>' +
          '<span class="petit doux">' + esc(dJour(x.depart + x.rab * JOUR)) + ' → ' + esc(dJour(x.finMarge)) + ' · météo, repos, imprévus</span></span>' +
          '<span class="compteur"><button type="button" data-marge-moins="' + esc(pm.id) + '" aria-label="Un jour de marge en moins (' + esc(pm.nom) + ')">−</button>' +
          '<output aria-live="polite">' + x.margeSection + '</output>' +
          '<button type="button" data-marge-plus="' + esc(pm.id) + '" aria-label="Un jour de marge en plus (' + esc(pm.nom) + ')">+</button></span></div></div>' +
          '</div></details>';
      }
    });

    html += '<div class="boutons"><button type="button" class="bouton plein" id="plan-copier">Copier le résumé</button>' +
      '<button type="button" class="bouton" id="plan-reset">Revenir aux valeurs de départ</button></div>' +
      '<p class="doux petit">« Copier le résumé » prépare un texte à me renvoyer pour figer ces dates dans le fichier du voyage.</p>';

    html += blocScenarios();

    var zone = $('#planificateur');
    var y = window.scrollY;
    zone.innerHTML = html;
    window.scrollTo(0, y);
    majSousTitre();
  }

  function majSousTitre() {
    var cal = calendrier();
    $('#sous-titre').innerHTML = esc(dCourt(cal.debut) + ' → ' + dCourt(cal.fin)) + ' · ' +
      donnees.pays.map(drapeau).join(' ') + (donnees.voyage.datesProvisoires ? ' · dates provisoires' : '');
  }

  function resumeTexte() {
    var cal = calendrier();
    var lignes = ['Plan du voyage : départ ' + versIso(cal.debut) + ', fin ' + versIso(cal.fin) + ' (' + jours(Math.round((cal.fin - cal.debut) / JOUR)) + ')'];
    cal.etapes.forEach(function (x) {
      lignes.push(x.num + '. ' + x.etape.nom + ' : ' + versIso(x.arrivee) + ' → ' + versIso(x.depart) + ' (' + jours(x.total) + ', base ' + joursBase(x.etape) + ')' +
        (x.activites.length ? ' — ' + x.activites.map(function (a) { return a.nom; }).join(', ') : ''));
      if (x.marge) lignes.push('   Rab : ' + jours(x.marge) + ' (' + versIso(x.depart) + ' → ' + versIso(x.finMarge) + ') — ' + detailMarge(x));
    });
    return lignes.join('\n');
  }

  function copier(texte, message) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(texte).then(function () { toast(message || 'Résumé copié'); }, function () { secours(); });
    } else secours();
    function secours() {
      var t = document.createElement('textarea');
      t.value = texte; document.body.appendChild(t); t.select();
      try { document.execCommand('copy'); toast(message || 'Résumé copié'); } catch (e) { toast('Copie impossible'); }
      t.remove();
    }
  }

  /* ---------- Réservations ---------- */
  var filtreResa = 'tout';
  function detailsResa(r) {
    var lieu = r.lieu ? esc(r.lieu) + (r.arrivee ? ' → ' + esc(r.arrivee) : '') : '';
    return (lieu ? '<p class="petit" style="margin:4px 0 0">📍 ' + lieu + '</p>' : '') +
      (r.compagnie ? '<p class="petit doux" style="margin:2px 0 0">' + esc(r.compagnie) + '</p>' : '') +
      (r.numero ? '<p class="petit" style="margin:6px 0 0">N° <span class="code">' + esc(r.numero) + '</span> <button class="puce" data-copier="' + esc(r.numero) + '">Copier</button></p>' : '') +
      (r.notes ? '<p class="petit doux" style="margin:6px 0 0">' + esc(r.notes) + '</p>' : '') +
      (lienDriveSur(r.lienDrive) ? '<div class="boutons"><a class="bouton" href="' + esc(r.lienDrive) + '" target="_blank" rel="noopener noreferrer">Ouvrir le PDF (Drive)</a></div>' : '');
  }
  function carteResa(r) {
    var t = TYPES[r.type] || TYPES.autre;
    return '<div class="bloc"><div class="ligne" style="align-items:flex-start"><span class="resa-type" aria-hidden="true">' + t.ico + '</span>' +
      '<div style="flex:1;min-width:0"><p class="surtitre">' + esc(t.nom) + '</p><h3>' + esc(r.titre) + '</h3>' +
      '<p class="petit">' + esc(dLong(versDate(r.date))) + (r.heure ? ' à <b>' + esc(r.heure) + '</b>' : '') + '</p>' +
      detailsResa(r) + '</div></div></div>';
  }
  function rendreReservations() {
    var toutes = reservationsTriees();
    if (!toutes.length) {
      $('#reservations').innerHTML = '<div class="bloc vide"><p style="font-size:2rem;margin:0">🗂️</p><h3>Aucune réservation pour l\'instant</h3>' +
        '<p class="doux">Dictez-moi vos réservations (vols, bus, trains, voiture, visites) : date, heure, lieu et lien Drive du PDF. Le numéro de réservation reste dans le PDF : le site est public. Elles apparaîtront ici et sur l\'accueil.</p></div>';
      return;
    }
    var types = Object.keys(TYPES).filter(function (k) { return toutes.some(function (r) { return (r.type || 'autre') === k; }); });
    var html = '<div class="filtres" role="group" aria-label="Filtrer par type">' +
      '<button class="puce" data-filtre="tout" aria-pressed="' + (filtreResa === 'tout') + '">Tout</button>' +
      types.map(function (k) { return '<button class="puce" data-filtre="' + k + '" aria-pressed="' + (filtreResa === k) + '">' + TYPES[k].ico + ' ' + esc(TYPES[k].nom) + '</button>'; }).join('') + '</div>';
    var auj = aujourdhui();
    var liste = toutes.filter(function (r) { return filtreResa === 'tout' || (r.type || 'autre') === filtreResa; });
    var avenir = liste.filter(function (r) { return versDate(r.date) >= auj; });
    var passees = liste.filter(function (r) { return versDate(r.date) < auj; });
    html += avenir.map(carteResa).join('');
    if (passees.length) html += '<h3 class="doux">Passées</h3>' + passees.map(carteResa).join('');
    $('#reservations').innerHTML = html;
  }

  /* ---------- Déroulants réutilisables ---------- */
  function deroulant(ico, titre, sous, corps, droite, attrs) {
    return '<details class="deroulant"' + (attrs || '') + '><summary><span class="ico-rond" aria-hidden="true">' + ico + '</span>' +
      '<span><span class="titre-d">' + titre + '</span>' + (sous ? '<span class="sous-d">' + sous + '</span>' : '') + '</span>' +
      (droite || '') + '</summary><div class="corps">' + corps + '</div></details>';
  }
  function puces(points) {
    return (points || []).length ? '<ul>' + points.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul>' : '';
  }

  /* ---------- Conseils (groupés par catégorie, déroulants) ---------- */
  function rendreConseils() {
    var liste = donnees.conseils || [];
    if (!liste.length) { $('#conseils').innerHTML = '<div class="bloc vide"><p class="doux">Aucun conseil pour l\'instant.</p></div>'; return; }
    var cats = [];
    liste.forEach(function (c) { var k = c.categorie || 'Divers'; if (cats.indexOf(k) < 0) cats.push(k); });
    $('#conseils').innerHTML = cats.map(function (k) {
      return '<h3 class="categorie">' + esc(k) + '</h3>' + liste.filter(function (c) { return (c.categorie || 'Divers') === k; }).map(function (c) {
        return deroulant(esc(c.icone || '💡'), esc(c.titre), esc(c.resume || ''), puces(c.points), '',
          ' data-recherche="' + esc(normaliser([k, c.titre, c.resume].concat(c.points || []).join(' '))) + '"');
      }).join('');
    }).join('') + '<div class="bloc vide" id="aucun-conseil" hidden><p style="font-size:2rem;margin:0">🔍</p><h3>Aucun conseil trouvé</h3><p class="doux">Essayez un autre mot : altitude, argent, frontière…</p></div>';
    filtrerConseils();
  }
  function filtrerConseils() {
    var q = normaliser($('#recherche-conseils').value).trim();
    var mots = q ? q.split(/\s+/) : [];
    var n = 0, titre = null, vus = 0;
    function clore() { if (titre) titre.hidden = !vus; }
    Array.prototype.forEach.call($('#conseils').children, function (el) {
      if (el.classList.contains('categorie')) { clore(); titre = el; vus = 0; return; }
      if (!el.hasAttribute('data-recherche')) return;
      var texte = el.getAttribute('data-recherche');
      var ok = mots.every(function (m) { return texte.indexOf(m) >= 0; });
      el.hidden = !ok;
      if (ok) { n++; vus++; }
    });
    clore();
    var vide = $('#aucun-conseil');
    if (vide) vide.hidden = !q || n > 0;
  }

  /* ---------- Propositions ---------- */
  var STATUTS_PROP = { 'a-decider': 'À décider', acceptee: 'Retenue', refusee: 'Pas retenue' };
  /* ---------- À faire : liste à cocher, cochée sur ce téléphone ---------- */
  var CLE_FAIT = 'voyage-afaire-v1';
  var CATS_AFAIRE = [
    ['avant', '📋', 'Avant le départ'], ['vol', '✈️', 'Vols'], ['bus', '🚌', 'Bus et bateaux'], ['train', '🚆', 'Trains'],
    ['activite', '🎟️', 'Billets et excursions'], ['voiture', '🚗', 'Locations de voiture'], ['hebergement', '🛏️', 'Hébergements'], ['sante', '🧪', 'Santé']
  ];
  var faits = (function () { try { return JSON.parse(localStorage.getItem(CLE_FAIT)) || {}; } catch (e) { return {}; } })();
  function sauverFaits() { try { localStorage.setItem(CLE_FAIT, JSON.stringify(faits)); } catch (e) { /* ignoré */ } apresSauvegarde(); }

  function listeAFaire() {
    var cal = calendrier(), auj = aujourdhui();
    var quand = {};
    cal.etapes.forEach(function (x) { quand[x.etape.id] = x; });
    var l = (donnees.aFaire || []).map(function (a) {
      var x = a.etape && quand[a.etape];
      return Object.assign({}, a, { date: x ? (a.fin ? (x.finMarge || x.depart) : x.arrivee) : null });
    });
    // Un hébergement par étape (sauf les nuits comprises dans le circuit du Sud Lípez)
    cal.etapes.forEach(function (x) {
      var e = x.etape;
      if (e.id === 'sud-lipez') return;
      var h = heb(e);
      l.push({ id: 'heb-' + e.id, categorie: 'hebergement', titre: e.nom, detail: (h.nom || jours(x.total) + ' sur place') + ' · ' + statutHeb(h.statut)[1].toLowerCase(),
        date: x.arrivee, fait: hebRegle(h.statut), delai: e.pays === 'patagonie' ? 60 : undefined, heb: true });
    });
    l.forEach(function (a) {
      a.coche = a.heb ? a.fait : (Object.prototype.hasOwnProperty.call(faits, a.id) ? !!faits[a.id] : !!a.fait);
      a.echeance = echeance(a, cal);
      a.etat = etatEcheance(a, auj);
    });
    return l;
  }
  /* Les prochaines choses à faire : celles dont l'échéance arrive en premier. */
  function prioritesAFaire(n) {
    return listeAFaire().filter(function (a) { return !a.coche; }).sort(function (a, b) { return a.echeance - b.echeance; }).slice(0, n);
  }
  function caseAFaire(a) {
    var badge = a.etat === 'retard' ? ' <span class="badge alerte">En retard</span>' : (a.etat === 'bientot' ? ' <span class="badge option">Bientôt</span>' : (a.tot && !a.coche ? ' <span class="badge suggestion">Très tôt</span>' : ''));
    return '<label class="case' + (a.coche ? ' fait' : '') + '"><input type="checkbox" data-fait="' + esc(a.id) + '"' + (a.coche ? ' checked' : '') + '>' +
      '<span class="case-corps"><b>' + esc(a.titre) + '</b>' + badge +
      (a.detail ? '<br><span class="petit doux">' + esc(a.detail) + '</span>' : '') +
      (a.coche ? '' : '<br><span class="petit echeance' + (a.etat ? ' ' + a.etat : '') + '">À faire avant le ' + esc(dAn(a.echeance)) + '</span>') + '</span>' +
      pastilleQui(a.id) + '</label>';
  }
  var CLE_MASQUER = 'voyage-afaire-masquer-v1';
  var masquerFaits = (function () { try { return localStorage.getItem(CLE_MASQUER) === '1'; } catch (e) { return false; } })();

  function rendreAFaire() {
    var l = listeAFaire();
    var nbFaits = l.filter(function (a) { return a.coche; }).length;
    var html = '<div class="bloc"><div class="ligne entre"><b>' + nbFaits + ' sur ' + l.length + ' faits</b><span class="doux petit">Cochez au fur et à mesure</span></div>' +
      '<div class="jauge"><span style="width:' + Math.round(nbFaits / Math.max(1, l.length) * 100) + '%"></span></div>' +
      (function () {
        var retard = l.filter(function (a) { return a.etat === 'retard'; }).length, bientot = l.filter(function (a) { return a.etat === 'bientot'; }).length;
        return retard || bientot ? '<p style="margin:10px 0 0">' + (retard ? '<span class="badge alerte">' + retard + ' en retard</span> ' : '') + (bientot ? '<span class="badge option">' + bientot + ' à faire dans le mois</span>' : '') + '</p>' : '';
      })() +
      '<p class="doux petit" style="margin:8px 0 0">Chaque ligne indique une date limite conseillée. Les cases cochées restent sur ce téléphone.</p>' +
      '<div class="defile" style="margin-top:10px" role="group" aria-label="Filtrer par personne">' +
      [['tout', 'Tout'], ['0', nomQui(0)], ['1', nomQui(1)]].map(function (f) { return '<button type="button" class="puce" data-filtre-qui="' + f[0] + '" aria-pressed="' + (filtreQui === f[0]) + '">' + esc(f[1]) + '</button>'; }).join('') +
      (nbFaits ? '<button type="button" class="puce" id="afaire-masquer" aria-pressed="' + masquerFaits + '">Masquer ce qui est fait</button>' : '') + '</div>' +
      '<details class="plus-info"><summary>Qui fait quoi ?</summary><p class="petit doux" style="margin:4px 0 0">Indiquez vos prénoms, puis touchez le petit rond à droite d\'une ligne pour l\'attribuer : à l\'un, à l\'autre, ou aux deux.</p>' +
      '<div class="rangee"><label class="champ" style="flex:1">Prénom 1<input type="text" data-nom-qui="0" value="' + esc(qui.noms[0] || '') + '" maxlength="20" autocomplete="off"></label>' +
      '<label class="champ" style="flex:1">Prénom 2<input type="text" data-nom-qui="1" value="' + esc(qui.noms[1] || '') + '" maxlength="20" autocomplete="off"></label></div></details></div>';
    if (filtreQui !== 'tout') l = l.filter(function (a) { var v = qui.taches[a.id]; return v === +filtreQui || v === 2; });
    CATS_AFAIRE.forEach(function (c) {
      var items = l.filter(function (a) { return a.categorie === c[0]; }).sort(function (a, b) { return a.echeance - b.echeance; });
      if (!items.length) return;
      var n = items.filter(function (a) { return a.coche; }).length;
      var corps = items.filter(function (a) { return !masquerFaits || !a.coche; }).map(caseAFaire).join('') ||
        '<p class="petit doux" style="margin:10px 0 0">Tout est fait dans cette catégorie ✓</p>';
      html += deroulant(c[1], esc(c[2]), n + ' sur ' + items.length + ' faits', corps,
        '<span class="badge ' + (n === items.length ? 'ok' : 'a-decider') + '">' + n + '/' + items.length + '</span>',
        ' data-afaire-cat="' + c[0] + '"' + (afaireOuvertes[c[0]] ? ' open' : ''));
    });
    if (filtreQui !== 'tout' && !l.length) html += '<div class="bloc vide"><p class="doux">Aucune tâche attribuée à ' + esc(nomQui(+filtreQui)) + ' pour l\'instant.</p></div>';
    var y = window.scrollY;
    $('#afaire').innerHTML = html;
    window.scrollTo(0, y);
  }
  var afaireOuvertes = {};

  /* ---------- Budget : recalculé à partir de l'itinéraire et des réglages du calculateur ---------- */
  var fmtEuro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  function euros(n) { return fmtEuro.format(Math.round(n / 10) * 10); }
  function fourchette(c) { return c[0] === c[1] ? euros(c[0]) : euros(c[0]) + ' à ' + euros(c[1]); }

  function calculBudget() {
    var B = donnees.budget || { parJour: {}, fixes: [], personnes: 1 };
    var cal = calendrier();
    var postes = [
      { id: 'vie', ico: '🏠', titre: 'Vie sur place', lignes: [] },
      { id: 'excursions', ico: '🎟️', titre: 'Excursions et entrées', lignes: [] },
      { id: 'transports', ico: '🚌', titre: 'Transports entre étapes', lignes: [] },
      { id: 'fixes', ico: '✈️', titre: 'Vols, assurance, locations', lignes: [] }
    ];
    bilanPays(cal).forEach(function (b) {
      var pj = B.parJour[b.pays.id];
      if (!pj || !b.total) return;
      postes[0].lignes.push({ titre: b.pays.nom + ' : ' + jours(b.total) + ' × ' + pj[0] + ' à ' + pj[1] + ' €', cout: [b.total * pj[0], b.total * pj[1]] });
    });
    cal.etapes.forEach(function (x) {
      x.activites.forEach(function (a) { if (a.cout) postes[1].lignes.push({ titre: a.nom + ' (' + x.etape.nom + ')', cout: a.cout }); });
      var t = x.etape.trajet;
      if (t && t.cout) postes[2].lignes.push({ titre: 'Vers ' + x.etape.nom + ' : ' + nomsModes(t), cout: t.cout });
    });
    (B.fixes || []).forEach(function (fx) { postes[3].lignes.push({ titre: fx.titre, cout: fx.cout }); });
    var total = [0, 0];
    postes.forEach(function (p) {
      p.total = p.lignes.reduce(function (s, l) { return [s[0] + l.cout[0], s[1] + l.cout[1]]; }, [0, 0]);
      total[0] += p.total[0]; total[1] += p.total[1];
    });
    var finVoyage = donnees.voyage.fin ? versDate(donnees.voyage.fin) + JOUR : cal.fin;
    return { postes: postes, total: total, personnes: B.personnes || 1, note: B.note, detailJour: B.parJourDetail,
      joursPlanifies: Math.round((cal.fin - cal.debut) / JOUR), joursLibres: Math.max(0, Math.round((finVoyage - cal.fin) / JOUR)) };
  }

  function rendreBudget() {
    var b = calculBudget(), n = b.personnes;
    var html = '<div class="bloc bloc-heros"><p class="surtitre">Budget estimé par personne</p>' +
      '<p class="grand-chiffre" style="font-size:2rem">' + euros(b.total[0]) + ' à ' + euros(b.total[1]) + '</p>' +
      (n > 1 ? '<p class="doux" style="margin:8px 0 0">Pour ' + n + ' : <b style="color:#fff">' + euros(b.total[0] * n) + ' à ' + euros(b.total[1] * n) + '</b></p>' : '') +
      '<p class="doux petit" style="margin:6px 0 0">Calculé sur ' + jours(b.joursPlanifies) + ' planifiés' +
      (b.joursLibres ? ' · ' + jours(b.joursLibres) + ' pas encore attribués, non comptés' : '') + '</p></div>';

    // Répartition par poste
    html += '<div class="bloc"><p class="surtitre">Répartition</p>' + b.postes.map(function (p) {
      var pct = b.total[1] ? Math.round((p.total[0] + p.total[1]) / (b.total[0] + b.total[1]) * 100) : 0;
      return '<div style="margin-top:10px"><div class="ligne entre"><span>' + p.ico + ' <b>' + esc(p.titre) + '</b></span><span class="petit">' + fourchette(p.total) + '</span></div>' +
        '<div class="jauge"><span style="width:' + pct + '%;background:var(--accent)"></span></div></div>';
    }).join('') + '</div>';

    html += '<p class="intro" style="margin:0 0 10px">Touchez un poste pour voir le détail.</p>';
    html += b.postes.map(function (p) {
      var corps = (p.id === 'vie' && b.detailJour ? '<p class="petit doux">' + esc(b.detailJour) + '</p>' : '') +
        '<ul class="activites">' + p.lignes.map(function (l) {
          return '<li><div class="ligne entre" style="align-items:flex-start"><span class="petit">' + esc(l.titre) + '</span><b class="petit" style="white-space:nowrap">' + fourchette(l.cout) + '</b></div></li>';
        }).join('') + '</ul>';
      return deroulant(p.ico, esc(p.titre), pluriel(p.lignes.length, 'ligne') + ' · ' + fourchette(p.total), corps);
    }).join('');
    html += '<div class="bloc"><p class="petit doux" style="margin:0">' + esc(b.note || '') + ' Le budget se met à jour tout seul quand vous changez les durées ou les activités dans l\'onglet Dates, et quand je modifie l\'itinéraire. Prévoir environ 10 % de réserve.</p></div>';
    $('#budget').innerHTML = html;
  }

  /* ================================================================
     Outils personnels : dépenses, convertisseur, bagages, journal, notes d'étape.
     Tout reste sur ce téléphone (localStorage). « Sauvegarder mes données » en fait une copie.
     ================================================================ */
  var CLES = { depenses: 'voyage-depenses-v1', taux: 'voyage-taux-v1', bagages: 'voyage-bagages-v1', journal: 'voyage-journal-v1', notes: 'voyage-notes-v1' };
  function lire(cle, defaut) {
    try { var v = JSON.parse(localStorage.getItem(cle)); return v == null ? defaut : v; } catch (e) { return defaut; }
  }
  function ecrire(cle, v) { try { localStorage.setItem(cle, JSON.stringify(v)); } catch (e) { toast('Enregistrement impossible sur ce téléphone'); } apresSauvegarde(); }
  function nombre(s) { var n = parseFloat(String(s).replace(/\s/g, '').replace(',', '.')); return isFinite(n) ? n : null; }
  var fmtNombre = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
  var fmtEntier = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
  function eurosPrecis(n) { return (Math.abs(n) >= 100 ? fmtEntier.format(n) : fmtNombre.format(Math.round(n * 100) / 100)) + ' €'; }
  function isoAuj() { return versIso(aujourdhui()); }

  /* Section du voyage (pays) et étape correspondant à une date */
  function situer(ms, cal) {
    if (ms < cal.debut) return { id: 'avant', nom: 'Avant le départ' };
    for (var i = 0; i < cal.etapes.length; i++) {
      var x = cal.etapes[i];
      if (ms < (x.finMarge || x.depart)) return { id: x.etape.pays, nom: paysDe(x.etape.pays).nom, etape: x, jour: Math.round((ms - cal.debut) / JOUR) + 1 };
    }
    return { id: 'apres', nom: 'Après le retour' };
  }

  /* ---------- Devises ---------- */
  /* Taux de secours, très approximatifs : remplacés par les taux du jour dès qu'il y a du réseau,
     ou par le taux saisi à la main (utile en Argentine et en Bolivie, où le taux réel diffère souvent). */
  var DEVISES = {
    ARS: { nom: 'Peso argentin', court: 'pesos argentins', secours: 1600 },
    CLP: { nom: 'Peso chilien', court: 'pesos chiliens', secours: 1050 },
    BOB: { nom: 'Boliviano', court: 'bolivianos', secours: 8 },
    PEN: { nom: 'Sol péruvien', court: 'soles', secours: 4 },
    USD: { nom: 'Dollar américain', court: 'dollars', secours: 1.1 }
  };
  var SOURCE_TAUX = 'https://open.er-api.com/v6/latest/EUR';
  var taux = lire(CLES.taux, { auto: {}, date: null, manuel: {}, devise: 'ARS' });
  function tauxDe(code) {
    if (code === 'EUR') return 1;
    return taux.manuel[code] || taux.auto[code] || DEVISES[code].secours;
  }
  function origineTaux(code) {
    if (taux.manuel[code]) return 'taux saisi par vous';
    if (taux.auto[code] && taux.date) return 'taux du ' + dCourt(versDate(taux.date));
    return 'taux approximatif, pas encore mis à jour';
  }
  var majTauxEnCours = false;
  function majTaux(force) {
    if (majTauxEnCours || !navigator.onLine) { if (force && !navigator.onLine) toast('Pas de réseau : taux inchangés'); return; }
    if (!force && taux.date === versIso(Date.now())) return;
    majTauxEnCours = true;
    fetch(SOURCE_TAUX).then(function (r) { if (!r.ok) throw new Error(); return r.json(); }).then(function (d) {
      if (!d || !d.rates) throw new Error();
      Object.keys(DEVISES).forEach(function (k) { if (typeof d.rates[k] === 'number' && d.rates[k] > 0) taux.auto[k] = d.rates[k]; });
      taux.date = versIso(Date.now());
      ecrire(CLES.taux, taux);
      if (force) toast('Taux mis à jour ✓');
      if (vueCourante() === 'devises') rendreDevises();
      if (vueCourante() === 'horsligne') verifierHL();
    }).catch(function () { if (force) toast('Mise à jour des taux impossible'); }).then(function () { majTauxEnCours = false; });
  }

  function rendreDevises() {
    var code = DEVISES[taux.devise] ? taux.devise : 'ARS', d = DEVISES[code], t = tauxDe(code);
    var html = '<div class="defile" role="group" aria-label="Monnaie">' + Object.keys(DEVISES).map(function (k) {
      return '<button type="button" class="puce" data-devise="' + k + '" aria-pressed="' + (k === code) + '">' + esc(DEVISES[k].nom) + '</button>';
    }).join('') + '</div>';
    html += '<div class="bloc"><label class="champ">Montant en ' + esc(d.court) + ' (' + code + ')' +
      '<input type="text" inputmode="decimal" id="conv-local" autocomplete="off" placeholder="0"></label>' +
      '<p class="conv-egal" aria-hidden="true">=</p>' +
      '<label class="champ">Montant en euros<input type="text" inputmode="decimal" id="conv-eur" autocomplete="off" placeholder="0"></label>' +
      '<p class="petit doux" style="margin:12px 0 0">1 € = <b>' + fmtNombre.format(t) + ' ' + code + '</b> · ' + esc(origineTaux(code)) + '</p></div>';

    // Repères : montants ronds dans la monnaie locale
    var ordre = Math.pow(10, Math.round(Math.log(t) / Math.LN10));
    html += '<div class="bloc"><p class="surtitre">Repères</p><div class="reperes">' + [1, 2, 5, 10, 20, 50, 100, 200].map(function (m) {
      var v = m * ordre;
      return '<span>' + fmtNombre.format(v) + ' ' + code + '</span><b>' + eurosPrecis(v / t) + '</b>';
    }).join('') + '</div></div>';

    html += '<div class="bloc"><p class="surtitre">Taux</p>' +
      '<label class="champ">Taux obtenu sur place (' + code + ' pour 1 €)' +
      '<input type="text" inputmode="decimal" id="taux-manuel" autocomplete="off" placeholder="Laisser vide pour le taux automatique" value="' + (taux.manuel[code] ? esc(fmtNombre.format(taux.manuel[code]).replace(/\s/g, '')) : '') + '"></label>' +
      '<p class="petit doux" style="margin:8px 0 0">À remplir si le taux que vous obtenez vraiment (bureau de change, retrait) est différent du taux officiel. Il sert aussi pour vos dépenses.</p>' +
      '<div class="boutons"><button type="button" class="bouton" id="taux-maj">Mettre à jour les taux</button></div>' +
      '<p class="petit doux" style="margin:8px 0 0">Les taux se mettent à jour tout seuls quand il y a du réseau, et restent disponibles hors ligne.</p></div>';
    $('#devises').innerHTML = html;
  }

  /* ---------- Dépenses réelles ---------- */
  var CATS_DEPENSE = [['hebergement', '🛏️', 'Hébergement'], ['repas', '🍽️', 'Repas'], ['transport', '🚌', 'Transport'], ['activite', '🎟️', 'Activités'], ['autre', '🛍️', 'Autre']];
  var depenses = lire(CLES.depenses, []);
  var dernierChoix = { devise: 'EUR', cat: 'repas' };
  function catDepense(id) { return CATS_DEPENSE.filter(function (c) { return c[0] === id; })[0] || CATS_DEPENSE[4]; }

  function rendreDepenses() {
    var cal = calendrier(), auj = aujourdhui();
    var nb = (donnees.budget && donnees.budget.personnes) || 1;
    var total = depenses.reduce(function (s, d) { return s + d.eur; }, 0);
    var html = '<div class="bloc bloc-heros"><p class="surtitre">Dépensé jusqu\'ici</p>' +
      '<p class="grand-chiffre" style="font-size:2.2rem">' + eurosPrecis(total) + '</p>' +
      (nb > 1 ? '<p class="doux" style="margin:8px 0 0">Soit <b style="color:#fff">' + eurosPrecis(total / nb) + '</b> par personne</p>' : '') + '</div>';
    html += blocBudgetRestant(cal, auj, total, nb);

    // Saisie
    var ici = situer(auj, cal);
    if (dernierChoix.devise === 'EUR' && !depenses.length && taux.devise && ici.etape) dernierChoix.devise = taux.devise;
    html += '<form class="bloc" id="form-depense" novalidate><p class="surtitre">Ajouter une dépense</p>' +
      '<div class="rangee"><label class="champ" style="flex:2">Montant<input type="text" inputmode="decimal" name="montant" autocomplete="off" placeholder="0" required></label>' +
      '<label class="champ" style="flex:1">Monnaie<select name="devise">' + ['EUR'].concat(Object.keys(DEVISES)).map(function (k) {
        return '<option value="' + k + '"' + (k === dernierChoix.devise ? ' selected' : '') + '>' + k + '</option>';
      }).join('') + '</select></label></div>' +
      '<div class="choix" role="radiogroup" aria-label="Catégorie">' + CATS_DEPENSE.map(function (c) {
        return '<label><input type="radio" name="cat" value="' + c[0] + '"' + (c[0] === dernierChoix.cat ? ' checked' : '') + '><span>' + c[1] + ' ' + esc(c[2]) + '</span></label>';
      }).join('') + '</div>' +
      '<div class="rangee"><label class="champ" style="flex:1">Date<input type="date" name="date" value="' + esc(isoAuj()) + '"></label></div>' +
      '<label class="champ">Note (facultatif)<input type="text" name="note" autocomplete="off" maxlength="80" placeholder="Restaurant, bus pour…"></label>' +
      '<p class="petit doux" style="margin:10px 0 0">Notez le montant payé pour vous ' + (nb > 1 ? nb : '') + ' : l\'appli calcule la part par personne.</p>' +
      '<div class="boutons"><button type="submit" class="bouton plein">Ajouter</button></div></form>';

    if (!depenses.length) {
      html += '<div class="bloc vide"><p style="font-size:2rem;margin:0">🧾</p><h3>Aucune dépense notée</h3><p class="doux">Notez vos dépenses au fur et à mesure pour les comparer au budget prévu.</p></div>';
      $('#depenses').innerHTML = html;
      return;
    }

    // Par section : dépensé, moyenne par jour et par personne, comparée au budget quotidien prévu
    var parSection = {}, ordreSections = [];
    depenses.forEach(function (d) {
      var s = situer(versDate(d.date), cal);
      if (!parSection[s.id]) { parSection[s.id] = { nom: s.nom, total: 0 }; ordreSections.push(s.id); }
      parSection[s.id].total += d.eur;
    });
    var bilans = bilanPays(cal), parJour = (donnees.budget && donnees.budget.parJour) || {};
    html += '<div class="bloc"><p class="surtitre">Par section</p>' + ['avant'].concat(donnees.pays.map(function (p) { return p.id; }), ['apres']).filter(function (id) { return parSection[id]; }).map(function (id) {
      var s = parSection[id], b = bilans.filter(function (y) { return y.pays.id === id; })[0], pj = parJour[id], ligne = '';
      if (b && b.debut != null) {
        var ecoules = Math.max(1, Math.min(b.total, Math.round((Math.min(auj + JOUR, b.fin) - b.debut) / JOUR)));
        var moyenne = s.total / nb / ecoules;
        ligne = '<p class="petit doux" style="margin:2px 0 0">' + eurosPrecis(moyenne) + ' par jour et par personne sur ' + jours(ecoules) +
          (pj ? ' · prévu ' + pj[0] + ' à ' + pj[1] + ' € (hors excursions et grands trajets)' : '') + '</p>';
        if (pj) ligne += '<div class="jauge' + (moyenne > pj[1] ? ' depasse' : '') + '"><span style="width:' + Math.min(100, Math.round(moyenne / pj[1] * 100)) + '%"></span></div>';
      }
      return '<div style="margin-top:12px"><div class="ligne entre"><b>' + esc(s.nom) + '</b><b>' + eurosPrecis(s.total) + '</b></div>' + ligne + '</div>';
    }).join('') + '</div>';

    // Par catégorie
    html += '<div class="bloc"><p class="surtitre">Par catégorie</p>' + CATS_DEPENSE.map(function (c) {
      var t = depenses.filter(function (d) { return catDepense(d.cat)[0] === c[0]; }).reduce(function (s, d) { return s + d.eur; }, 0);
      if (!t) return '';
      return '<div style="margin-top:10px"><div class="ligne entre"><span>' + c[1] + ' <b>' + esc(c[2]) + '</b></span><span class="petit">' + eurosPrecis(t) + ' · ' + Math.round(t / total * 100) + ' %</span></div>' +
        '<div class="jauge"><span style="width:' + Math.round(t / total * 100) + '%;background:var(--accent)"></span></div></div>';
    }).join('') + '</div>';

    // Liste, la plus récente en premier
    var liste = depenses.slice().sort(function (a, b) { return b.date.localeCompare(a.date) || b.id - a.id; });
    var jourCourant = null;
    html += '<div class="bloc"><div class="ligne entre"><p class="surtitre">Toutes les dépenses (' + liste.length + ')</p><button type="button" class="puce" id="depenses-copier">Copier</button></div>' +
      liste.map(function (d) {
        var c = catDepense(d.cat), tete = '';
        if (d.date !== jourCourant) { jourCourant = d.date; tete = '<p class="jour-liste">' + esc(dJour(versDate(d.date))) + '</p>'; }
        return tete + '<div class="ligne-depense"><span class="resa-type" aria-hidden="true">' + c[1] + '</span>' +
          '<span class="case-corps"><b>' + esc(d.note || c[2]) + '</b>' + (d.devise !== 'EUR' ? '<br><span class="petit doux">' + fmtNombre.format(d.montant) + ' ' + esc(d.devise) + '</span>' : '') + '</span>' +
          '<b style="white-space:nowrap">' + eurosPrecis(d.eur) + '</b>' +
          '<button type="button" class="suppr" data-suppr-depense="' + d.id + '" aria-label="Supprimer : ' + esc(d.note || c[2]) + '">×</button></div>';
      }).join('') + '</div>';
    $('#depenses').innerHTML = html;
  }
  function ajouterDepense(f) {
    var m = nombre(f.montant.value);
    if (!m || m <= 0) { toast('Indiquez un montant'); f.montant.focus(); return; }
    var devise = f.devise.value, cat = f.cat.value || 'autre';
    depenses.push({ id: Date.now(), date: f.date.value || isoAuj(), montant: m, devise: devise, eur: m / tauxDe(devise), cat: cat, note: f.note.value.trim() });
    dernierChoix = { devise: devise, cat: cat };
    ecrire(CLES.depenses, depenses);
    rendreDepenses();
    toast('Dépense ajoutée ✓');
  }
  function texteDepenses() {
    return ['Date;Catégorie;Note;Montant;Monnaie;Euros'].concat(depenses.slice().sort(function (a, b) { return a.date.localeCompare(b.date) || a.id - b.id; }).map(function (d) {
      return [d.date, catDepense(d.cat)[2], (d.note || '').replace(/;/g, ','), String(d.montant).replace('.', ','), d.devise, (Math.round(d.eur * 100) / 100).toFixed(2).replace('.', ',')].join(';');
    })).join('\n');
  }

  /* ---------- Bagages ---------- */
  var bagages = lire(CLES.bagages, { coches: {}, perso: [] });
  function listeBagages() {
    var cats = (donnees.bagages || []).map(function (c) {
      return { id: c.id, icone: c.icone, titre: c.titre, items: (c.items || []).map(function (i) { return { id: i.id, nom: i.nom, detail: i.detail }; }) };
    });
    bagages.perso.forEach(function (p) {
      var c = cats.filter(function (x) { return x.id === p.cat; })[0] || cats.filter(function (x) { return x.id === 'perso'; })[0];
      if (!c) { c = { id: 'perso', icone: '➕', titre: 'Mes ajouts', items: [] }; cats.push(c); }
      c.items.push({ id: p.id, nom: p.nom, perso: true });
    });
    return cats;
  }
  var bagagesOuverts = {};
  function rendreBagages() {
    var cats = listeBagages();
    var tous = cats.reduce(function (l, c) { return l.concat(c.items); }, []);
    var n = tous.filter(function (i) { return bagages.coches[i.id]; }).length;
    var html = '<div class="bloc"><div class="ligne entre"><b>' + n + ' sur ' + tous.length + ' dans le sac</b>' +
      (n ? '<button type="button" class="puce" id="bagages-vider">Tout décocher</button>' : '') + '</div>' +
      '<div class="jauge"><span style="width:' + Math.round(n / Math.max(1, tous.length) * 100) + '%"></span></div>' +
      '<p class="doux petit" style="margin:8px 0 0">La liste resservira à chaque fois que vous refaites le sac : « Tout décocher » la remet à zéro.</p></div>';
    cats.forEach(function (c) {
      var k = c.items.filter(function (i) { return bagages.coches[i.id]; }).length;
      var corps = c.items.map(function (i) {
        return '<label class="case' + (bagages.coches[i.id] ? ' fait' : '') + '"><input type="checkbox" data-bagage="' + esc(i.id) + '"' + (bagages.coches[i.id] ? ' checked' : '') + '>' +
          '<span class="case-corps"><b>' + esc(i.nom) + '</b>' + (i.detail ? '<br><span class="petit doux">' + esc(i.detail) + '</span>' : '') + '</span>' +
          (i.perso ? '<button type="button" class="suppr" data-suppr-bagage="' + esc(i.id) + '" aria-label="Retirer ' + esc(i.nom) + ' de la liste">×</button>' : '') + '</label>';
      }).join('');
      html += deroulant(esc(c.icone || '🎒'), esc(c.titre), k + ' sur ' + c.items.length, corps,
        '<span class="badge ' + (k === c.items.length ? 'ok' : 'a-decider') + '">' + k + '/' + c.items.length + '</span>',
        ' data-bagages-cat="' + esc(c.id) + '"' + (bagagesOuverts[c.id] ? ' open' : ''));
    });
    html += '<form class="bloc" id="form-bagage" novalidate><p class="surtitre">Ajouter un objet</p>' +
      '<div class="rangee"><label class="champ" style="flex:2">Objet<input type="text" name="nom" autocomplete="off" maxlength="60" placeholder="Jumelles, carnet…"></label>' +
      '<label class="champ" style="flex:1.4">Catégorie<select name="cat">' + (donnees.bagages || []).map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.titre) + '</option>'; }).join('') + '</select></label></div>' +
      '<div class="boutons"><button type="submit" class="bouton plein">Ajouter</button></div></form>';
    $('#bagages').innerHTML = html;
  }

  /* ---------- Journal de bord ---------- */
  var HUMEURS = [['5', '😍', 'Génial'], ['4', '🙂', 'Bien'], ['3', '😐', 'Moyen'], ['2', '😕', 'Difficile'], ['1', '😫', 'Très dur']];
  var journal = lire(CLES.journal, {});
  var dateJournal = null;
  function humeur(v) { return HUMEURS.filter(function (h) { return h[0] === String(v); })[0]; }
  function rendreJournal() {
    var cal = calendrier();
    var date = dateJournal || isoAuj(), e = journal[date] || {};
    var s = situer(versDate(date), cal);
    var html = '<form class="bloc" id="form-journal" novalidate><p class="surtitre">' + (journal[date] ? 'Modifier la page' : 'Écrire la page du jour') + '</p>' +
      '<label class="champ">Jour<input type="date" name="date" id="journal-date" value="' + esc(date) + '"></label>' +
      '<p class="petit doux" style="margin:6px 0 0">' + esc(dLong(versDate(date))) + (s.etape ? ' · jour ' + s.jour + ' · ' + esc(s.etape.etape.nom) : '') + '</p>' +
      '<div class="choix humeurs" role="radiogroup" aria-label="Humeur du jour">' + HUMEURS.map(function (h) {
        return '<label><input type="radio" name="humeur" value="' + h[0] + '"' + (String(e.humeur) === h[0] ? ' checked' : '') + '><span title="' + esc(h[2]) + '"><span aria-hidden="true">' + h[1] + '</span><span class="sr-only">' + esc(h[2]) + '</span></span></label>';
      }).join('') + '</div>' +
      '<label class="champ">Ce qu\'on a fait, vu, mangé…<textarea name="texte" rows="5" placeholder="Quelques lignes suffisent.">' + esc(e.texte || '') + '</textarea></label>' +
      '<div class="boutons"><button type="submit" class="bouton plein">Enregistrer</button></div></form>';

    var dates = Object.keys(journal).sort().reverse();
    if (!dates.length) {
      html += '<div class="bloc vide"><p style="font-size:2rem;margin:0">📓</p><h3>Le journal est vide</h3><p class="doux">Une note par jour, même courte : dans cinq mois, ce sera le meilleur souvenir du voyage.</p></div>';
    } else {
      html += '<div class="ligne entre" style="margin:18px 4px 8px"><h3 class="categorie" style="margin:0">' + pluriel(dates.length, 'page') + '</h3><button type="button" class="puce" id="journal-copier">Copier tout</button></div>' +
        dates.map(function (d) {
          var j = journal[d], h = humeur(j.humeur), x = situer(versDate(d), cal);
          return '<div class="bloc page-journal"><div class="ligne entre"><p class="surtitre">' + esc(dJour(versDate(d))) + (x.etape ? ' · J' + x.jour + ' · ' + esc(x.etape.etape.nom) : '') + '</p>' +
            (h ? '<span class="humeur" title="' + esc(h[2]) + '">' + h[1] + '</span>' : '') + '</div>' +
            (j.texte ? '<p class="texte-journal">' + esc(j.texte) + '</p>' : '') +
            '<div class="boutons"><button type="button" class="puce" data-journal-modifier="' + esc(d) + '">Modifier</button>' +
            '<button type="button" class="puce" data-journal-supprimer="' + esc(d) + '">Supprimer</button></div></div>';
        }).join('');
    }
    $('#journal').innerHTML = html;
  }
  function texteJournal() {
    var cal = calendrier();
    return Object.keys(journal).sort().map(function (d) {
      var j = journal[d], h = humeur(j.humeur), x = situer(versDate(d), cal);
      return dLong(versDate(d)) + (x.etape ? ' · jour ' + x.jour + ' · ' + x.etape.etape.nom : '') + (h ? ' ' + h[1] : '') + '\n' + (j.texte || '');
    }).join('\n\n');
  }

  /* ---------- Notes personnelles par étape ---------- */
  var notesPerso = lire(CLES.notes, {});

  /* ---------- Export vers l'agenda (.ics) ---------- */
  function telecharger(nom, contenu, type) {
    var url = URL.createObjectURL(new Blob([contenu], { type: type }));
    var a = document.createElement('a');
    a.href = url; a.download = nom; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }
  function exporterAgenda() {
    var cal = calendrier();
    function jourIcs(ms) { return versIso(ms).replace(/-/g, ''); }
    function texte(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
    function plier(l) { var r = []; while (l.length > 60) { r.push(l.slice(0, 60)); l = ' ' + l.slice(60); } r.push(l); return r.join('\r\n'); }
    var tampon = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
    var lignes = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Voyage Amerique du Sud//FR', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:' + texte(donnees.voyage.titre)];
    function evenement(uid, debut, fin, titre, description, lieu) {
      lignes.push('BEGIN:VEVENT', 'UID:' + uid + '@voyage-amerique-du-sud', 'DTSTAMP:' + tampon, debut, fin, 'SUMMARY:' + texte(titre));
      if (description) lignes.push('DESCRIPTION:' + texte(description));
      if (lieu) lignes.push('LOCATION:' + texte(lieu));
      lignes.push('TRANSP:TRANSPARENT', 'END:VEVENT');
    }
    function journee(uid, debut, fin, titre, description, lieu) {
      evenement(uid, 'DTSTART;VALUE=DATE:' + jourIcs(debut), 'DTEND;VALUE=DATE:' + jourIcs(Math.max(fin, debut + JOUR)), titre, description, lieu);
    }
    ['aller', 'retour'].forEach(function (k) {
      var v = (donnees.vols || {})[k];
      if (v) journee('vol-' + k, dateVol(k, cal), dateVol(k, cal) + JOUR, '✈️ ' + v.titre, [v.duree, v.details].filter(Boolean).join('\n'));
    });
    cal.etapes.forEach(function (x) {
      var e = x.etape, h = e.hebergement, t = e.trajet;
      journee('etape-' + e.id, x.arrivee, x.depart, x.num + '. ' + e.nom,
        [t && t.resume ? 'Pour venir : ' + t.resume : '', h && h.nom ? 'Hébergement : ' + h.nom : '', x.activites.length ? 'Activités : ' + x.activites.map(function (a) { return a.nom; }).join(', ') : '', e.notes, notesPerso[e.id]].filter(Boolean).join('\n'),
        (h && h.adresse) || e.nom);
      if (x.marge) journee('marge-' + e.id, x.depart, x.finMarge, '⏳ Rab · ' + (x.margeSection ? paysDe(e.pays).nom : e.nom), detailMarge(x));
    });
    reservationsTriees().forEach(function (r, i) {
      var titre = (TYPES[r.type] || TYPES.autre).ico + ' ' + r.titre, d = versDate(r.date);
      var desc = [r.compagnie, r.notes, lienDriveSur(r.lienDrive) ? r.lienDrive : ''].filter(Boolean).join('\n');
      if (/^\d{2}:\d{2}$/.test(r.heure || '')) {
        // Heure locale du lieu, sans fuseau : l'agenda l'affiche telle quelle
        var hh = r.heure.replace(':', ''), fin = ('0' + Math.min(23, +hh.slice(0, 2) + 1)).slice(-2) + hh.slice(2);
        evenement('resa-' + i + '-' + r.date, 'DTSTART:' + jourIcs(d) + 'T' + hh + '00', 'DTEND:' + jourIcs(d) + 'T' + fin + '00', titre, desc, r.lieu);
      } else journee('resa-' + i + '-' + r.date, d, d + JOUR, titre, desc, r.lieu);
    });
    lignes.push('END:VCALENDAR');
    telecharger('voyage-amerique-du-sud.ics', lignes.map(plier).join('\r\n') + '\r\n', 'text/calendar;charset=utf-8');
    toast('Fichier agenda créé');
  }

  /* ---------- Sauvegarde et restauration des données du téléphone ---------- */
  function sauvegarder() {
    var copie = {};
    try {
      for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k.indexOf('voyage-') === 0) copie[k] = localStorage.getItem(k); }
    } catch (e) { toast('Sauvegarde impossible'); return; }
    telecharger('voyage-sauvegarde-' + versIso(Date.now()) + '.json', JSON.stringify({ appli: 'voyage-amerique-du-sud', date: new Date().toISOString(), donnees: copie }, null, 1), 'application/json');
    ecrire(CLES3.sauvegarde, Date.now());
    toast('Sauvegarde créée');
  }
  function restaurer(fichier) {
    var lecteur = new FileReader();
    lecteur.onload = function () {
      var s;
      try { s = JSON.parse(lecteur.result); } catch (e) { s = null; }
      if (!s || s.appli !== 'voyage-amerique-du-sud' || !s.donnees) { toast('Ce fichier n\'est pas une sauvegarde de l\'appli'); return; }
      if (!confirm('Remplacer les données de ce téléphone (cases cochées, dépenses, journal, notes) par celles de la sauvegarde du ' + dCourt(Date.parse(s.date)) + ' ?')) return;
      try {
        Object.keys(s.donnees).forEach(function (k) { if (k.indexOf('voyage-') === 0 && typeof s.donnees[k] === 'string') localStorage.setItem(k, s.donnees[k]); });
      } catch (e) { toast('Restauration impossible'); return; }
      location.reload();
    };
    lecteur.readAsText(fichier);
  }

  /* ================================================================
     Organisation : échéances, répartition des tâches, hébergements, scénarios,
     décisions sur les propositions, calendrier, fiches pays, infos d'urgence.
     Comme le reste, ces données restent sur le téléphone.
     ================================================================ */
  var CLES2 = { heb: 'voyage-hebergements-v1', scenarios: 'voyage-scenarios-v1', decisions: 'voyage-decisions-v1', qui: 'voyage-attributions-v1', urgence: 'voyage-urgence-v1' };
  var fmtDateAn = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  function dAn(ms) { return fmtDateAn.format(ms); }

  /* ---------- Échéances : date avant laquelle réserver ou préparer ---------- */
  /* Délai par défaut, en jours avant la date concernée. Le champ "delai" d'une ligne de aFaire le remplace.
     Ce sont des repères prudents, pas des dates officielles d'ouverture des ventes. */
  var DELAIS = { vol: 150, bus: 10, train: 60, activite: 30, voiture: 60, hebergement: 30, sante: 14, avant: 60 };
  function echeance(a, cal) {
    var ref = a.date || dateVol('aller', cal) || cal.debut;
    var delai = typeof a.delai === 'number' ? a.delai : (a.tot ? Math.max(120, DELAIS[a.categorie] || 30) : (DELAIS[a.categorie] || 30));
    return ref - delai * JOUR;
  }
  function etatEcheance(a, auj) {
    if (a.coche || a.echeance == null) return '';
    if (a.echeance < auj) return 'retard';
    return a.echeance - auj <= 30 * JOUR ? 'bientot' : '';
  }

  /* ---------- Qui s'occupe de quoi ---------- */
  var qui = lire(CLES2.qui, { noms: ['', ''], taches: {} });
  var filtreQui = 'tout';
  function nomQui(i) { return (qui.noms[i] || '').trim() || 'Personne ' + (i + 1); }
  function pastilleQui(id) {
    var v = qui.taches[id];
    var texte = v === 0 || v === 1 ? nomQui(v).charAt(0).toUpperCase() : (v === 2 ? '2' : '＋');
    var titre = v === 0 || v === 1 ? 'Pour ' + nomQui(v) : (v === 2 ? 'Pour vous deux' : 'À attribuer');
    return '<button type="button" class="qui' + (v == null ? '' : ' qui-' + v) + '" data-qui="' + esc(id) + '" aria-label="' + esc(titre) + ' : toucher pour changer" title="' + esc(titre) + '">' + esc(texte) + '</button>';
  }

  /* ---------- Hébergements ---------- */
  var STATUTS_HEB = [['a-chercher', 'À chercher', 'alerte'], ['repere', 'Repéré', 'option'], ['reserve', 'Réservé', 'prevu'], ['paye', 'Payé', 'ok']];
  var hebs = lire(CLES2.heb, {});
  function heb(e) {
    var h = hebs[e.id] || {}, base = e.hebergement || {};
    return { statut: h.statut || (base.reserve ? 'reserve' : 'a-chercher'), nom: h.nom || base.nom || '', prix: h.prix || '', lien: h.lien || '', adresse: base.adresse || '' };
  }
  function statutHeb(s) { return STATUTS_HEB.filter(function (x) { return x[0] === s; })[0] || STATUTS_HEB[0]; }
  function badgeHeb(s) { var x = statutHeb(s); return '<span class="badge ' + x[2] + '">' + esc(x[1]) + '</span>'; }
  function hebRegle(s) { return s === 'reserve' || s === 'paye'; }
  function lienSur(url) { return typeof url === 'string' && /^https:\/\/[^\s"'<>]+$/.test(url); }
  function majHeb(id, champ, valeur) {
    var h = hebs[id] || (hebs[id] = {});
    if (valeur === '' || valeur == null) delete h[champ]; else h[champ] = valeur;
    if (!Object.keys(h).length) delete hebs[id];
    ecrire(CLES2.heb, hebs);
  }
  function formulaireHeb(e) {
    var h = heb(e);
    return '<h3>Hébergement</h3><div class="choix" role="radiogroup" aria-label="Où en est l\'hébergement">' + STATUTS_HEB.map(function (s) {
      return '<label><input type="radio" name="heb-statut" data-heb="' + esc(e.id) + '" data-heb-champ="statut" value="' + s[0] + '"' + (h.statut === s[0] ? ' checked' : '') + '><span>' + esc(s[1]) + '</span></label>';
    }).join('') + '</div>' +
      '<div class="rangee" style="margin-top:10px"><label class="champ" style="flex:2">Nom<input type="text" data-heb="' + esc(e.id) + '" data-heb-champ="nom" value="' + esc(h.nom) + '" autocomplete="off" maxlength="80" placeholder="Hostal, refuge…"></label>' +
      '<label class="champ" style="flex:1">Prix total (€)<input type="text" inputmode="decimal" data-heb="' + esc(e.id) + '" data-heb-champ="prix" value="' + esc(h.prix) + '" autocomplete="off" placeholder="0"></label></div>' +
      '<label class="champ" style="margin-top:10px">Lien de la réservation<input type="url" data-heb="' + esc(e.id) + '" data-heb-champ="lien" value="' + esc(h.lien) + '" autocomplete="off" placeholder="https://…"></label>' +
      (lienSur(h.lien) ? '<p class="petit" style="margin:6px 0 0"><a href="' + esc(h.lien) + '" target="_blank" rel="noopener noreferrer">Ouvrir la réservation</a></p>' : '') +
      (h.adresse ? '<p class="petit" style="margin:6px 0 0">' + esc(h.adresse) + ' · <a href="' + esc(lienMaps(0, 0, h.nom + ' ' + h.adresse)) + '" target="_blank" rel="noopener noreferrer">Itinéraire</a></p>' : '');
  }
  function rendreHebergements() {
    var cal = calendrier();
    var lignes = cal.etapes.filter(function (x) { return x.etape.id !== 'sud-lipez'; });
    var regles = lignes.filter(function (x) { return hebRegle(heb(x.etape).statut); });
    var nuits = lignes.reduce(function (s, x) { return s + x.total; }, 0), nuitsOk = regles.reduce(function (s, x) { return s + x.total; }, 0);
    var prix = lignes.reduce(function (s, x) { return s + (nombre(heb(x.etape).prix) || 0); }, 0);
    var html = '<div class="bloc"><div class="ligne entre"><b>' + regles.length + ' sur ' + lignes.length + ' étapes réservées</b><span class="petit doux">' + nuitsOk + ' nuits sur ' + nuits + '</span></div>' +
      '<div class="jauge"><span style="width:' + Math.round(nuitsOk / Math.max(1, nuits) * 100) + '%"></span></div>' +
      (prix ? '<p style="margin:10px 0 0">Total noté : <b>' + eurosPrecis(prix) + '</b></p>' : '') +
      '<p class="petit doux" style="margin:8px 0 0">Touchez une étape pour noter le nom, le prix et le lien de la réservation.</p></div>';
    var section = null;
    lignes.forEach(function (x) {
      var e = x.etape, h = heb(e), p = paysDe(e.pays);
      if (e.pays !== section) { section = e.pays; html += '<h3 class="categorie">' + esc(p.nom) + '</h3>'; }
      html += '<button class="etape-carte" data-fiche="' + esc(e.id) + '"><span class="num" style="background:' + esc(p.couleur) + '">' + x.num + '</span>' +
        '<span class="etape-corps"><h4>' + esc(e.nom) + '</h4><p class="petit">' + esc(dCourt(x.arrivee)) + ' → ' + esc(dCourt(x.depart)) + ' · ' + pluriel(x.total, 'nuit') + '</p>' +
        '<p class="petit doux">' + (h.nom ? esc(h.nom) : 'Rien de noté') + (nombre(h.prix) ? ' · ' + eurosPrecis(nombre(h.prix)) : '') + '</p></span>' + badgeHeb(h.statut) + '</button>';
    });
    $('#hebergements').innerHTML = html;
  }

  /* ---------- Scénarios : plusieurs versions du calculateur, comparées côte à côte ---------- */
  var scenarios = lire(CLES2.scenarios, []);
  function copiePlan(p) { return JSON.parse(JSON.stringify({ debut: p.debut || null, jours: p.jours || {}, activites: p.activites || {}, marges: p.marges || {} })); }
  function mesurer(p) {
    var garde = plan, r;
    plan = p;
    try {
      var cal = calendrier(), b = calculBudget();
      r = { fin: cal.fin, duree: Math.round((cal.fin - cal.debut) / JOUR), budget: b.total, rates: conflits(cal).length, sections: bilanPays(cal).map(function (x) { return x.total; }) };
    } finally { plan = garde; }
    return r;
  }
  function blocScenarios() {
    var html = '<div class="bloc"><p class="surtitre">Scénarios</p>' +
      '<p class="petit doux" style="margin:0">Enregistrez la version actuelle sous un nom, modifiez les durées ou les activités, puis comparez.</p>' +
      '<div class="boutons"><button type="button" class="bouton" id="scenario-enregistrer">Enregistrer ce plan comme scénario</button></div>';
    if (scenarios.length) {
      var cols = [{ nom: 'Plan actuel', m: mesurer(plan) }].concat(scenarios.map(function (s) { return { nom: s.nom, m: mesurer(s.plan), id: s.id }; }));
      var ref = cols[0].m;
      function ecart(v, base, unite) { var d = v - base; return d ? ' <span class="ecart">' + (d > 0 ? '+' : '−') + Math.abs(d) + unite + '</span>' : ''; }
      function ligne(titre, f) { return '<tr><th scope="row">' + titre + '</th>' + cols.map(function (c, i) { return '<td>' + f(c.m, i) + '</td>'; }).join('') + '</tr>'; }
      html += '<div class="table-defile"><table class="comparatif"><thead><tr><td></td>' + cols.map(function (c) { return '<th scope="col">' + esc(c.nom) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        ligne('Fin', function (m) { return esc(dCourt(m.fin)); }) +
        ligne('Durée', function (m, i) { return m.duree + ' j' + (i ? ecart(m.duree, ref.duree, ' j') : ''); }) +
        ligne('Budget mini', function (m, i) { return euros(m.budget[0]) + (i ? ecart(Math.round((m.budget[0] - ref.budget[0]) / 10) * 10, 0, ' €') : ''); }) +
        ligne('Budget maxi', function (m, i) { return euros(m.budget[1]) + (i ? ecart(Math.round((m.budget[1] - ref.budget[1]) / 10) * 10, 0, ' €') : ''); }) +
        (cols.some(function (c) { return c.m.rates; }) ? ligne('Dates fixées ratées', function (m) { return m.rates ? '<b style="color:var(--alerte)">' + m.rates + '</b>' : '0'; }) : '') +
        donnees.pays.map(function (p, k) { return ligne(esc(p.nom), function (m, i) { return m.sections[k] + ' j' + (i ? ecart(m.sections[k], ref.sections[k], '') : ''); }); }).join('') +
        '</tbody></table></div><p class="petit doux" style="margin:8px 0 0">Budget par personne. Les écarts sont donnés par rapport au plan actuel.</p>' +
        scenarios.map(function (s) {
          return '<div class="ligne entre scenario"><b>' + esc(s.nom) + '</b><span><button type="button" class="puce" data-scenario-charger="' + s.id + '">Charger</button> ' +
            '<button type="button" class="puce" data-scenario-supprimer="' + s.id + '">Supprimer</button></span></div>';
        }).join('');
    }
    return html + '</div>';
  }

  /* ---------- Propositions décidées dans l'appli ---------- */
  var decisions = lire(CLES2.decisions, {});
  function statutProp(p) { return p.statut === 'a-decider' && decisions[p.id] ? decisions[p.id] : p.statut; }
  function nbPropositionsADecider() {
    return (donnees.propositions || []).filter(function (p) { return statutProp(p) === 'a-decider'; }).length;
  }
  /* Effet d'une proposition liée à des activités de l'itinéraire (champ "activites") */
  function effetProposition(p) {
    if (!(p.activites || []).length) return null;
    var avec = copiePlan(plan), sans = copiePlan(plan);
    p.activites.forEach(function (id) { avec.activites[id] = true; sans.activites[id] = false; });
    var a = mesurer(avec), s = mesurer(sans);
    return { jours: a.duree - s.duree, fin: a.fin, budget: [a.budget[0] - s.budget[0], a.budget[1] - s.budget[1]] };
  }
  function rendrePropositions() {
    var liste = donnees.propositions || [];
    var groupes = [['a-decider', 'À décider'], ['acceptee', 'Retenues'], ['refusee', 'Pas retenues']];
    var aEnvoyer = liste.filter(function (p) { return p.statut === 'a-decider' && decisions[p.id] && !(p.activites || []).length; });
    var html = aEnvoyer.length ? '<div class="bloc"><p class="surtitre">À me transmettre</p><p class="petit" style="margin:0">' + pluriel(aEnvoyer.length, 'décision') +
      ' change' + (aEnvoyer.length > 1 ? 'nt' : '') + ' l\'itinéraire lui-même (étapes, ordre, dates) : envoyez-les-moi pour que je les intègre.</p>' +
      '<div class="boutons"><button type="button" class="bouton plein" id="decisions-copier">Copier mes décisions</button></div></div>' : '';
    html += groupes.map(function (g) {
      var l = liste.filter(function (p) { return statutProp(p) === g[0]; });
      if (!l.length) return '';
      return '<h3 class="categorie">' + esc(g[1]) + ' (' + l.length + ')</h3>' + l.map(function (p) {
        var st = statutProp(p), locale = p.statut === 'a-decider', liee = (p.activites || []).length > 0, ef = locale && effetProposition(p);
        var corps = (p.impact ? '<p class="petit"><b>Impact :</b> ' + esc(p.impact) + '</p>' : '') + puces(p.details);
        if (ef) corps += '<p class="petit effet"><b>Si vous la retenez :</b> ' + (ef.jours ? '+' + jours(ef.jours) : 'même durée') + ', fin du voyage le ' + esc(dCourt(ef.fin)) +
          ', budget +' + euros(ef.budget[0]) + ' à +' + euros(ef.budget[1]) + ' par personne.</p>';
        if (locale) {
          corps += '<div class="boutons">' +
            (st !== 'acceptee' ? '<button type="button" class="bouton plein" data-decision="acceptee" data-prop="' + esc(p.id) + '">On retient</button>' : '') +
            (st !== 'refusee' ? '<button type="button" class="bouton" data-decision="refusee" data-prop="' + esc(p.id) + '">On ne retient pas</button>' : '') +
            (st !== 'a-decider' ? '<button type="button" class="bouton" data-decision="a-decider" data-prop="' + esc(p.id) + '">Remettre à décider</button>' : '') + '</div>' +
            '<p class="petit doux">' + (liee ? 'Les activités concernées se cochent ou se décochent toutes seules : dates et budget suivent.'
              : 'Cette idée modifie les étapes : après votre choix, je dois l\'intégrer à l\'itinéraire.') + '</p>';
        }
        var ico = st === 'a-decider' ? '💡' : (st === 'acceptee' ? '✅' : '✖️');
        return deroulant(ico, esc(p.titre), esc(p.resume || ''), corps || '<p class="doux petit">Déjà intégré à l\'itinéraire.</p>',
          '<span class="badge ' + esc(st) + '">' + esc(STATUTS_PROP[st] || st) + '</span>', ' data-prop-id="' + esc(p.id) + '"' + (propsOuvertes[p.id] ? ' open' : ''));
      }).join('');
    }).join('');
    $('#propositions').innerHTML = html;
  }
  var propsOuvertes = {};
  function texteDecisions() {
    return 'Nos décisions sur les propositions :\n' + (donnees.propositions || []).filter(function (p) { return p.statut === 'a-decider' && decisions[p.id]; }).map(function (p) {
      return '- ' + p.titre + ' : ' + (decisions[p.id] === 'acceptee' ? 'on retient' : 'on ne retient pas');
    }).join('\n');
  }

  /* ---------- Calendrier mois par mois ---------- */
  var fmtMois = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  function rendreCalendrier() {
    var cal = calendrier(), auj = aujourdhui(), parJour = {}, resas = {};
    cal.etapes.forEach(function (x) {
      for (var t = x.arrivee; t < x.depart; t += JOUR) parJour[t] = { x: x, premier: t === x.arrivee };
      if (x.marge) for (t = x.depart; t < x.finMarge; t += JOUR) parJour[t] = { x: x, marge: true };
    });
    reservationsTriees().forEach(function (r) { resas[versDate(r.date)] = true; });
    var volAller = dateVol('aller', cal), volRetour = dateVol('retour', cal);
    var html = '<div class="bloc legende-cal">' + donnees.pays.map(function (p) { return '<span><i style="background:' + esc(p.couleur) + '"></i>' + esc(p.nom) + '</span>'; }).join('') +
      '<span><i class="hachure"></i>Jours de marge</span><span><i class="point-resa"></i>Réservation</span></div>';
    var d0 = new Date(Math.min(cal.debut, volAller || cal.debut)), dFin = new Date(cal.fin);
    for (var an = d0.getUTCFullYear(), mois = d0.getUTCMonth(); an < dFin.getUTCFullYear() || (an === dFin.getUTCFullYear() && mois <= dFin.getUTCMonth()); mois++) {
      if (mois > 11) { mois = 0; an++; }
      var premier = Date.UTC(an, mois, 1), nb = new Date(Date.UTC(an, mois + 1, 0)).getUTCDate();
      var decalage = (new Date(premier).getUTCDay() + 6) % 7;
      html += '<div class="bloc mois"><h3>' + esc(fmtMois.format(premier)) + '</h3><div class="grille-mois" role="grid">' +
        ['L', 'M', 'M', 'J', 'V', 'S', 'D'].map(function (j) { return '<span class="jour-nom" aria-hidden="true">' + j + '</span>'; }).join('');
      for (var v = 0; v < decalage; v++) html += '<span></span>';
      for (var j = 1; j <= nb; j++) {
        var t = Date.UTC(an, mois, j), c = parJour[t], cl = 'jour' + (t === auj ? ' auj' : ''), contenu = '<b>' + j + '</b>';
        if (c) {
          var p = paysDe(c.x.etape.pays);
          html += '<button type="button" class="' + cl + (c.marge ? ' marge' : '') + (c.premier ? ' premier' : '') + '" style="--c:' + esc(p.couleur) + '" data-fiche="' + esc(c.x.etape.id) +
            '" aria-label="' + esc(dLong(t) + ' : ' + (c.marge ? 'marge après ' : '') + c.x.etape.nom) + '">' + contenu +
            (fixes[c.x.etape.id] && versDate(fixes[c.x.etape.id].date) === t ? '<small>🔒</small>' : (c.premier ? '<small>' + c.x.num + '</small>' : '')) + (resas[t] ? '<i class="point-resa"></i>' : '') + '</button>';
        } else {
          html += '<span class="' + cl + ' vide">' + contenu + (t === volAller || t === volRetour ? '<small>✈️</small>' : '') + '</span>';
        }
      }
      html += '</div></div>';
    }
    html += '<p class="petit doux">Le petit chiffre indique le numéro de l\'étape, le jour où vous y arrivez. Touchez un jour pour ouvrir l\'étape.</p>';
    $('#calendrier').innerHTML = html;
  }

  /* ---------- Fiches pays ---------- */
  var NOMS_PAYS_REEL = { argentine: 'Argentine', chili: 'Chili', bolivie: 'Bolivie', perou: 'Pérou' };
  var paysOuvert = null;
  function paysCourant() {
    var cal = calendrier(), auj = aujourdhui();
    var x = cal.etapes.filter(function (y) { return auj >= y.arrivee && auj < (y.finMarge || y.depart); })[0] || cal.etapes[0];
    return x.etape.paysReel;
  }
  function rendrePays() {
    var fiches = donnees.fichesPays || [], ouvert = paysOuvert || paysCourant(), cal = calendrier();
    $('#pays').innerHTML = fiches.map(function (f) {
      var et = cal.etapes.filter(function (x) { return x.etape.paysReel === f.id; });
      var nbJours = et.reduce(function (s, x) { return s + x.total; }, 0);
      var d = DEVISES[f.monnaie];
      var lignes = [
        ['💱', 'Monnaie', (d ? esc(d.nom) + ' (' + f.monnaie + ') · 1 € = ' + fmtNombre.format(tauxDe(f.monnaie)) + ' ' + f.monnaie + '<br><span class="doux">' + esc(origineTaux(f.monnaie)) + '</span>' : '') + (f.argent ? '<br>' + esc(f.argent) : '')],
        ['💶', 'Budget sur place', (function () {
          var bp = budgetPays(f.id, cal), nbp = (donnees.budget && donnees.budget.personnes) || 1, tx = tauxDe(f.monnaie);
          if (!bp[1]) return '';
          function rond(v) { return fmtEntier.format(Math.round(v / (v > 20000 ? 1000 : 100)) * (v > 20000 ? 1000 : 100)); }
          return euros(bp[0]) + ' à ' + euros(bp[1]) + (nbp > 1 ? ' pour vous ' + nbp : '') + ', soit environ ' + rond(bp[0] * tx) + ' à ' + rond(bp[1] * tx) + ' ' + f.monnaie +
            '<br><span class="doux">' + esc(f.liquide ? 'À prévoir en grande partie en liquide : retirer dès l\'arrivée dans une grande ville.' : 'Estimation : vie sur place, activités cochées et trajets.') + '</span>';
        })()],
        ['🕐', 'Heure', esc(f.heure || '')],
        ['🔌', 'Prises', esc(f.prises || '')],
        ['🆘', 'Urgences', (f.urgences || []).map(function (u) { return esc(u[0]) + ' <a href="tel:' + esc(u[1]) + '"><b>' + esc(u[1]) + '</b></a>'; }).join(' · ')],
        ['💧', 'Eau', esc(f.eau || '')],
        ['🛂', 'Entrée', esc(f.entree || '')],
        ['💵', 'Pourboire', esc(f.pourboire || '')]
      ].filter(function (l) { return l[2]; });
      var corps = '<ul class="fil-jour" style="margin-top:0">' + lignes.map(function (l) {
        return '<li><span class="fil-ico" aria-hidden="true">' + l[0] + '</span><span class="petit"><b>' + l[1] + '</b><br>' + l[2] + '</span></li>';
      }).join('') + '</ul>' + ((f.aSavoir || []).length ? '<p class="surtitre" style="margin-top:12px">À savoir</p>' + puces(f.aSavoir) : '') +
        '<div class="boutons"><a class="bouton" href="#devises" data-devise-ouvrir="' + esc(f.monnaie) + '">Convertisseur</a></div>';
      return deroulant(drapeau({ id: f.id }), esc(f.nom), pluriel(et.length, 'étape') + ' · ' + jours(nbJours), corps, '', ' data-pays-fiche="' + esc(f.id) + '"' + (f.id === ouvert ? ' open' : ''));
    }).join('') + '<p class="petit doux">Numéros et règles à revérifier juste avant le départ : ils peuvent changer.</p>';
  }

  /* ---------- Infos d'urgence : numéros publics par pays et vos propres numéros ---------- */
  var urgence = lire(CLES2.urgence, null) || [
    { id: 'u1', libelle: 'Assistance de l\'assurance voyage', valeur: '' },
    { id: 'u2', libelle: 'Numéro de contrat d\'assurance', valeur: '' },
    { id: 'u3', libelle: 'Opposition carte bancaire n° 1', valeur: '' },
    { id: 'u4', libelle: 'Opposition carte bancaire n° 2', valeur: '' },
    { id: 'u5', libelle: 'Ambassade de France en Argentine', valeur: '' },
    { id: 'u6', libelle: 'Ambassade de France au Chili', valeur: '' },
    { id: 'u7', libelle: 'Ambassade de France en Bolivie', valeur: '' },
    { id: 'u8', libelle: 'Ambassade de France au Pérou', valeur: '' },
    { id: 'u9', libelle: 'Proche à prévenir en France', valeur: '' }
  ];
  function telephone(v) { var t = String(v || '').replace(/[\s.()-]/g, ''); return /^\+?\d{3,15}$/.test(t) ? t : null; }
  function rendreUrgence() {
    var html = '<div class="bloc"><p class="surtitre">Numéros d\'urgence sur place</p>' + (donnees.fichesPays || []).map(function (f) {
      return '<div class="ligne-urgence"><span>' + drapeau({ id: f.id }) + ' <b>' + esc(f.nom) + '</b></span><span class="petit">' +
        (f.urgences || []).map(function (u) { return esc(u[0]) + ' <a href="tel:' + esc(u[1]) + '"><b>' + esc(u[1]) + '</b></a>'; }).join(' · ') + '</span></div>';
    }).join('') + '<p class="petit doux" style="margin:10px 0 0">À revérifier avant le départ.</p></div>';
    html += '<div class="bloc"><p class="surtitre">Mes numéros</p>' +
      '<p class="petit doux" style="margin:0 0 4px">À remplir une fois, consultables sans réseau. Ils restent sur ce téléphone : n\'y mettez ni numéro de carte, ni code, ni mot de passe.</p>' +
      urgence.map(function (u) {
        var tel = telephone(u.valeur);
        return '<div class="ligne-numero"><label class="champ">' + esc(u.libelle) +
          '<input type="text" data-urgence="' + esc(u.id) + '" value="' + esc(u.valeur) + '" autocomplete="off" maxlength="60" placeholder="À remplir"></label>' +
          (tel ? '<a class="bouton" href="tel:' + esc(tel) + '" aria-label="Appeler : ' + esc(u.libelle) + '">📞</a>' : '') +
          '<button type="button" class="suppr" data-suppr-urgence="' + esc(u.id) + '" aria-label="Retirer : ' + esc(u.libelle) + '">×</button></div>';
      }).join('') + '</div>';
    html += '<form class="bloc" id="form-urgence" novalidate><p class="surtitre">Ajouter une ligne</p>' +
      '<label class="champ">Intitulé<input type="text" name="libelle" autocomplete="off" maxlength="60" placeholder="Médecin traitant, banque…"></label>' +
      '<div class="boutons"><button type="submit" class="bouton plein">Ajouter</button></div></form>';
    $('#urgence').innerHTML = html;
  }

  /* ================================================================
     Le plan face à la réalité : dates fixées, recalage en cours de route,
     budget restant, préparation au hors-ligne, page de suivi pour les proches.
     ================================================================ */
  var CLES3 = { fixes: 'voyage-fixes-v1', cible: 'voyage-budget-cible-v1', sauvegarde: 'voyage-derniere-sauvegarde-v1', verif: 'voyage-derniere-verif-v1' };

  /* ---------- Dates fixées : une réservation verrouille le jour d'arrivée à une étape ---------- */
  var fixes = lire(CLES3.fixes, {});
  function ecartTexte(n) { return jours(Math.abs(n)) + (n > 0 ? ' trop tard' : ' trop tôt'); }
  /* Liste des dates fixées que le plan actuel ne respecte plus (dates verrouillées à la main et réservations du fichier). */
  function conflits(cal) {
    var l = [];
    cal.etapes.forEach(function (x) {
      var f = fixes[x.etape.id];
      if (f && /^\d{4}-\d{2}-\d{2}$/.test(f.date)) {
        var ecart = Math.round((x.arrivee - versDate(f.date)) / JOUR);
        if (ecart) l.push({ x: x, ecart: ecart, texte: 'arrivée fixée au ' + dJour(versDate(f.date)) + (f.motif ? ' (' + f.motif + ')' : '') + ', le plan y arrive le ' + dJour(x.arrivee) });
      }
    });
    (donnees.reservations || []).forEach(function (r) {
      var x = r.etape && cal.etapes.filter(function (y) { return y.etape.id === r.etape; })[0];
      if (!x || !/^\d{4}-\d{2}-\d{2}$/.test(r.date || '')) return;
      var d = versDate(r.date), fin = x.finMarge || x.depart;
      var ecart = d < x.arrivee - JOUR ? Math.round((x.arrivee - d) / JOUR) : (d > fin ? -Math.round((d - fin) / JOUR) : 0);
      if (ecart) l.push({ x: x, ecart: ecart, texte: 'réservation « ' + r.titre + ' » le ' + dJour(d) + ', le plan vous place à cette étape du ' + dCourt(x.arrivee) + ' au ' + dCourt(fin) });
    });
    return l;
  }
  function blocConflits(cal) {
    var l = conflits(cal);
    if (!l.length) return '';
    return '<div class="bloc alerte-bloc" role="alert"><p class="surtitre">⚠️ ' + pluriel(l.length, 'date') + ' fixée' + (l.length > 1 ? 's' : '') + ' en conflit</p>' + l.map(function (c) {
      return '<p class="petit" style="margin:8px 0 0"><b>' + esc(c.x.etape.nom) + '</b> : ' + esc(c.texte) + ', soit <b>' + esc(ecartTexte(c.ecart)) + '</b>. ' +
        '<button type="button" class="lien-bouton" data-fiche="' + esc(c.x.etape.id) + '">Voir l\'étape</button></p>';
    }).join('') + '<p class="petit doux" style="margin:10px 0 0">Ajustez les durées ou les jours de marge avant ces étapes dans l\'onglet Dates, ou modifiez la date fixée.</p></div>';
  }
  function blocFixe(x) {
    var e = x.etape, f = fixes[e.id];
    if (!f) {
      return '<h3>Date fixée</h3><p class="petit doux" style="margin:0">Une réservation impose le jour d\'arrivée ici ? Verrouillez-le : l\'appli vous préviendra si un changement le fait rater.</p>' +
        '<div class="boutons"><button type="button" class="bouton" data-fixer="' + esc(e.id) + '" data-date="' + esc(versIso(x.arrivee)) + '">🔒 Verrouiller l\'arrivée au ' + esc(dJour(x.arrivee)) + '</button></div>';
    }
    var ecart = Math.round((x.arrivee - versDate(f.date)) / JOUR);
    return '<h3>Date fixée</h3><div class="info' + (ecart ? ' info-alerte' : '') + '"><b>Arrivée verrouillée</b>🔒 ' + esc(dLong(versDate(f.date))) +
      (ecart ? '<br><span class="petit">Le plan actuel vous y fait arriver le ' + esc(dJour(x.arrivee)) + ' : <b>' + esc(ecartTexte(ecart)) + '</b>.</span>' : '<br><span class="petit doux">Le plan actuel la respecte ✓</span>') + '</div>' +
      '<label class="champ" style="margin-top:10px">Pourquoi (facultatif)<input type="text" data-fixe-motif="' + esc(e.id) + '" value="' + esc(f.motif || '') + '" maxlength="50" autocomplete="off" placeholder="Refuge réservé, billet du train…"></label>' +
      '<div class="rangee" style="margin-top:10px;align-items:flex-end"><label class="champ" style="flex:1">Jour fixé<input type="date" data-fixe-date="' + esc(e.id) + '" value="' + esc(f.date) + '"></label>' +
      '<button type="button" class="bouton" data-defixer="' + esc(e.id) + '">Déverrouiller</button></div>';
  }
  var nbConflitsVus = null;
  function surveillerConflits() {
    var n = conflits(calendrier()).length;
    if (nbConflitsVus != null && n > nbConflitsVus) setTimeout(function () { toast('⚠️ Ce changement fait rater une date fixée'); }, 40);
    nbConflitsVus = n;
  }

  /* ---------- Recalage en cours de route ---------- */
  function etapeDuJour(cal, auj) { return cal.etapes.filter(function (x) { return auj >= x.arrivee && auj < x.depart; })[0]; }
  function margeDuJour(cal, auj) { return cal.etapes.filter(function (x) { return x.marge && auj >= x.depart && auj < x.finMarge; })[0]; }
  function blocRecalage(x, auj) {
    var e = x.etape, m = rabEtape(e.id) + margePays(e.pays), peutPartir = joursBase(e) > 0 && x.depart - auj > JOUR;
    return '<details class="plus-info"><summary>Changer le programme</summary>' +
      '<p class="petit doux" style="margin:4px 0 0">Rab restant (' + esc(e.nom) + ' et section ' + esc(paysDe(e.pays).nom) + ') : <b>' + jours(m) + '</b>. ' +
      (m ? 'Un jour de plus ici est pris sur cette marge : les sections suivantes ne bougent pas.' : 'Il n\'y a plus de marge : un jour de plus ici décale toute la suite.') + '</p>' +
      '<div class="boutons"><button type="button" class="bouton" data-recaler="plus">Rester un jour de plus</button>' +
      (peutPartir ? '<button type="button" class="bouton" data-recaler="moins">Partir un jour plus tôt</button>' : '') + '</div></details>';
  }
  function recaler(sens) {
    var cal = calendrier(), auj = aujourdhui(), x = etapeDuJour(cal, auj), msg;
    if (x) {
      var e = x.etape, m = margePays(e.pays), nomSection = paysDe(e.pays).nom, re = rabEtape(e.id);
      if (sens === 'plus') {
        plan.jours[e.id] = joursBase(e) + 1;
        if (re > 0) { plan.marges[cleRab(e.id)] = re - 1; msg = 'Un jour de plus à ' + e.nom + ', pris sur son rab (reste ' + jours(re - 1) + ')'; }
        else if (m > 0) { plan.marges[e.pays] = m - 1; msg = 'Un jour de plus à ' + e.nom + ', pris sur la marge (reste ' + jours(m - 1) + ')'; }
        else msg = 'Un jour de plus à ' + e.nom + ' : toute la suite est décalée d\'un jour';
      } else if (sens === 'moins' && joursBase(e) > 0 && x.depart - auj > JOUR) {
        plan.jours[e.id] = joursBase(e) - 1;
        plan.marges[e.pays] = m + 1;
        msg = 'Départ de ' + e.nom + ' avancé d\'un jour ; le jour gagné rejoint la marge ' + nomSection;
      }
    } else {
      var mg = margeDuJour(cal, auj);
      if (!mg) return;
      var pid = mg.etape.pays, kr = cleRab(mg.etape.id);
      if (sens === 'plus') {
        if (mg.margeSection) plan.marges[pid] = margePays(pid) + 1; else plan.marges[kr] = mg.rab + 1;
        msg = 'Un jour de marge en plus : la suite est décalée d\'un jour';
      }
      else if (sens === 'repartir') {
        var garde = Math.round((auj + JOUR - mg.depart) / JOUR), rendus = mg.marge - garde;
        if (rendus <= 0) return;
        if (!confirm('Repartir demain ? Les ' + jours(rendus) + ' de marge non utilisés sont abandonnés et toute la suite du voyage est avancée d\'autant.')) return;
        // le rab de l'étape passe en premier, puis celui de la section
        plan.marges[kr] = Math.min(mg.rab, garde);
        if (mg.finSection) plan.marges[pid] = Math.max(0, garde - mg.rab);
        msg = 'Départ demain : la suite est avancée de ' + jours(rendus);
      }
    }
    if (!msg) return;
    sauverPlan(); rafraichir(); toast(msg);
  }

  /* ---------- Budget restant ---------- */
  function budgetCible() {
    var v = lire(CLES3.cible, null);
    if (typeof v === 'number' && v > 0) return v;
    var b = calculBudget();
    return Math.round((b.total[0] + b.total[1]) / 2 / 100) * 100;
  }
  function blocBudgetRestant(cal, auj, total, nb) {
    var cible = budgetCible(), reste = cible * nb - total;
    var restants = Math.round((cal.fin - Math.max(auj, cal.debut)) / JOUR);
    var html = '<div class="bloc"><p class="surtitre">Pour tenir le budget</p>' +
      '<label class="champ">Budget total visé, par personne (€)<input type="text" inputmode="decimal" id="budget-cible" value="' + cible + '" autocomplete="off"></label>' +
      '<div class="jauge' + (reste < 0 ? ' depasse' : '') + '" style="margin-top:12px"><span style="width:' + Math.min(100, Math.round(total / Math.max(1, cible * nb) * 100)) + '%"></span></div>';
    if (reste < 0) html += '<p style="margin:10px 0 0"><b>Budget dépassé de ' + eurosPrecis(-reste) + '</b>' + (nb > 1 ? ' pour vous ' + nb : '') + '.</p>';
    else {
      html += '<p style="margin:10px 0 0">Il reste <b>' + eurosPrecis(reste) + '</b>' + (nb > 1 ? ' pour vous ' + nb : '') + '.</p>';
      if (restants > 0) html += '<p class="grand-chiffre" style="font-size:1.6rem;margin:8px 0 0">' + eurosPrecis(reste / restants) + ' <span class="petit doux" style="font-weight:600">par jour' + (nb > 1 ? ' à ' + nb : '') + '</span></p>' +
        '<p class="petit doux" style="margin:4px 0 0">' + (nb > 1 ? 'Soit ' + eurosPrecis(reste / restants / nb) + ' par personne, sur ' : 'Sur ') + jours(restants) + ' restants. Ce montant comprend tout ce qui reste à payer : vols, excursions et locations non encore notés.</p>';
    }
    return html + '</div>';
  }
  /* Budget estimé dans un pays (vie sur place, activités cochées, trajets), pour tout le groupe, en euros */
  function budgetPays(id, cal) {
    var B = donnees.budget || {}, pj = B.parJour || {}, nb = B.personnes || 1, mini = 0, maxi = 0;
    cal.etapes.forEach(function (x) {
      if (x.etape.paysReel !== id) return;
      var j = x.total + (x.marge || 0), p = pj[x.etape.pays] || [0, 0];
      mini += j * p[0]; maxi += j * p[1];
      x.activites.forEach(function (a) { if (a.cout) { mini += a.cout[0]; maxi += a.cout[1]; } });
      var t = x.etape.trajet;
      if (t && t.cout && (t.modes || [])[0] !== 'vol') { mini += t.cout[0]; maxi += t.cout[1]; }
    });
    return [mini * nb, maxi * nb];
  }

  /* ---------- Prêt pour le hors-ligne ? ---------- */
  var etatHL = null, progresHL = '';
  function ageTexte(ms) {
    var h = Math.round((Date.now() - ms) / 3600000);
    return h < 1 ? 'à l\'instant' : (h < 24 ? 'il y a ' + h + ' h' : 'il y a ' + pluriel(Math.round(h / 24), 'jour'));
  }
  function prochainesEtapes(n) {
    var cal = calendrier(), auj = aujourdhui();
    var i = cal.etapes.findIndex(function (x) { return auj < (x.finMarge || x.depart); });
    return i < 0 ? [] : cal.etapes.slice(i, i + n);
  }
  function verifierHL() {
    var cal = calendrier(), auj = aujourdhui(), r = [];
    var sw = !!(navigator.serviceWorker && navigator.serviceWorker.controller);
    r.push({ ok: sw, titre: 'Appli enregistrée sur le téléphone', detail: sw ? 'Elle s\'ouvre sans réseau.' : 'Ouvrez l\'appli une fois avec du réseau, puis rouvrez-la.' });
    var verif = lire(CLES3.verif, 0);
    r.push({ ok: verif ? Date.now() - verif < 7 * 86400000 : false, titre: 'Itinéraire à jour', detail: verif ? 'Vérifié ' + ageTexte(verif) + '.' : 'Jamais vérifié avec du réseau.' });
    r.push({ ok: taux.date ? Date.now() - versDate(taux.date) < 8 * 86400000 : false, titre: 'Taux de change', detail: taux.date ? 'Mis à jour le ' + dCourt(versDate(taux.date)) + '.' : 'Jamais mis à jour : taux approximatifs.', action: ['taux-maj', 'Mettre à jour'] });
    var proches = prochainesEtapes(3), bientot = auj >= cal.debut - 3 * JOUR && auj < cal.fin;
    if (bientot) {
      var manquantes = proches.filter(function (x) { var m = meteo[x.etape.id]; return !m || Date.now() - m.t > 24 * 3600000; });
      r.push({ ok: !manquantes.length, titre: 'Météo des prochaines étapes', detail: manquantes.length ? 'À charger : ' + manquantes.map(function (x) { return x.etape.nom; }).join(', ') + '.' : proches.map(function (x) { return x.etape.nom; }).join(', ') + '.', action: manquantes.length ? ['hl-meteo', 'Charger'] : null });
    } else r.push({ ok: null, titre: 'Météo des prochaines étapes', detail: 'Utile à partir de quelques jours avant le départ.' });
    var perso = depenses.length || Object.keys(journal).length || Object.keys(notesPerso).length || Object.keys(hebs).length;
    var sauv = lire(CLES3.sauvegarde, 0);
    r.push({ ok: !perso ? null : (sauv ? Date.now() - sauv < 14 * 86400000 : false), titre: 'Sauvegarde de vos données',
      detail: !perso ? 'Rien à sauvegarder pour l\'instant.' : (sauv ? 'Dernière sauvegarde ' + ageTexte(sauv) + '.' : 'Jamais faite : dépenses, journal et notes n\'existent que sur ce téléphone.'), action: perso ? ['sauvegarder', 'Sauvegarder'] : null });
    var billets = reservationsTriees().filter(function (x) { var d = versDate(x.date); return d >= auj && d <= auj + 7 * JOUR && lienDriveSur(x.lienDrive); });
    if (billets.length) r.push({ ok: null, titre: 'Billets des 7 prochains jours', detail: billets.map(function (x) { return x.titre; }).join(', ') + '. Dans Drive, activez « Disponible hors connexion » pour ces PDF : l\'appli ne peut pas le vérifier.' });
    etatHL = r;
    var urls = listeTuiles();
    var attente = [];
    if ('caches' in window) {
      attente.push(caches.open('tuiles-prechargees-v2').then(function (c) { return c.keys(); }).then(function (k) {
        var n = Math.min(k.length, urls.length);
        r.splice(1, 0, { ok: n >= urls.length * 0.9, titre: 'Carte hors ligne', detail: n + ' morceaux sur ' + urls.length + ' autour des étapes.' + (n < urls.length * 0.9 ? ' À télécharger en wifi (environ ' + Math.round(urls.length * 0.02) + ' Mo).' : ''), action: n < urls.length * 0.9 ? ['hl-carte', 'Télécharger'] : null });
      }).catch(function () { /* ignoré */ }));
    } else r.splice(1, 0, { ok: false, titre: 'Carte hors ligne', detail: 'Ce navigateur ne le permet pas.' });
    if (navigator.storage && navigator.storage.persisted) {
      attente.push(navigator.storage.persisted().then(function (p) {
        r.push({ ok: p ? true : null, titre: 'Données protégées', detail: p ? 'Le téléphone ne les effacera pas pour faire de la place.' : 'Le téléphone peut effacer les données d\'un site peu utilisé : installez l\'appli sur l\'écran d\'accueil et faites des sauvegardes.' });
      }).catch(function () { /* ignoré */ }));
    }
    Promise.all(attente).then(function () { if (vueCourante() === 'horsligne') dessinerHL(); });
  }
  function dessinerHL() {
    var r = etatHL || [], manque = r.filter(function (x) { return x.ok === false; }).length;
    var html = '<div class="bloc bloc-heros"><p class="surtitre">' + (navigator.onLine ? 'Vous avez du réseau' : 'Vous êtes hors ligne') + '</p>' +
      '<h3 style="font-size:1.4rem;margin:0">' + (manque ? pluriel(manque, 'point') + ' à régler avant de perdre le réseau' : 'Tout est prêt ✓') + '</h3></div>' +
      (progresHL ? '<div class="bloc" role="status"><p style="margin:0">' + esc(progresHL) + '</p></div>' : '') +
      r.map(function (x) {
        return '<div class="bloc ligne-hl"><span class="etat-hl ' + (x.ok === true ? 'oui' : (x.ok === false ? 'non' : 'neutre')) + '" aria-hidden="true">' + (x.ok === true ? '✓' : (x.ok === false ? '!' : 'i')) + '</span>' +
          '<div style="flex:1;min-width:0"><b>' + esc(x.titre) + '</b><p class="petit doux" style="margin:2px 0 0">' + esc(x.detail) + '</p>' +
          (x.action ? '<div class="boutons" style="margin-top:8px"><button type="button" class="bouton" id="' + x.action[0] + '">' + esc(x.action[1]) + '</button></div>' : '') + '</div></div>';
      }).join('') +
      '<p class="petit doux">À faire en wifi, la veille d\'une zone sans réseau : Carretera Austral, Sud Lípez, treks.</p>';
    $('#horsligne').innerHTML = html;
  }
  function rendreHorsLigne() { if (!etatHL) etatHL = []; dessinerHL(); verifierHL(); }

  /* ---------- Suivi pour les proches : lien en lecture seule contenant le plan du moment ---------- */
  var modeProches = false, planEnvoyeLe = null;
  function encoderPlan(p) {
    return btoa(unescape(encodeURIComponent(JSON.stringify(copiePlan(p))))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function decoderPlan(texte) {
    try {
      var b = texte.replace(/-/g, '+').replace(/_/g, '/');
      var p = JSON.parse(decodeURIComponent(escape(atob(b))));
      var propre = { debut: null, jours: {}, activites: {}, marges: {} };
      if (typeof p.debut === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.debut)) propre.debut = p.debut;
      ['jours', 'marges'].forEach(function (k) {
        Object.keys(p[k] || {}).slice(0, 300).forEach(function (id) { var v = p[k][id]; if (/^[a-z0-9-]{1,40}$/.test(id) && typeof v === 'number' && v >= 0 && v <= 60) propre[k][id] = Math.round(v); });
      });
      Object.keys(p.activites || {}).slice(0, 400).forEach(function (id) { if (/^[a-z0-9-]{1,40}$/.test(id)) propre.activites[id] = !!p.activites[id]; });
      return propre;
    } catch (e) { return null; }
  }
  /* Compte « Invité » (PIN 4242) : mêmes écrans en lecture seule que le lien de suivi, mais le plan vient de la synchronisation (donc à jour). */
  var estInvite = (function () {
    try { var s = JSON.parse(localStorage.getItem('voyage-sync-v2')); return !!(s && s.token && s.nom === 'Invité'); } catch (e) { return false; }
  })();
  (function () {
    if (estInvite) { modeProches = true; document.body.classList.add('mode-proches'); return; }
    var m = /[?&]suivi=([A-Za-z0-9_-]{1,6000})/.exec(location.search);
    var p = m && decoderPlan(m[1]);
    if (!p) return;
    plan = p; modeProches = true;
    var le = /[?&]le=(\d{4}-\d{2}-\d{2})/.exec(location.search);
    planEnvoyeLe = le ? le[1] : null;
    document.body.classList.add('mode-proches');
  })();
  function lienProches() {
    return location.origin + location.pathname + '?suivi=' + encoderPlan(plan) + '&le=' + versIso(Date.now()) + '#proches';
  }
  function fuseauDe(e) {
    var f = (donnees.fichesPays || []).filter(function (y) { return y.id === e.paysReel; })[0];
    return e.fuseau || (f && f.fuseau) || null;
  }
  function heureLocale(e) {
    var tz = fuseauDe(e);
    if (!tz) return null;
    try {
      var d = new Date();
      var la = new Date(d.toLocaleString('en-US', { timeZone: tz })), ici = new Date(d.toLocaleString('en-US', { timeZone: 'Europe/Paris' }));
      var ecart = Math.round((la - ici) / 3600000);
      return { heure: new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(d), ecart: ecart };
    } catch (err) { return null; }
  }
  function rendreProches() {
    var cal = calendrier(), auj = aujourdhui(), html = '';
    var x = etapeDuJour(cal, auj), mg = !x && margeDuJour(cal, auj), ici = x || mg;
    if (auj < cal.debut) {
      var n = Math.round(((dateVol('aller', cal) || cal.debut) - auj) / JOUR);
      html += '<div class="bloc bloc-heros"><p class="surtitre">Avant le départ</p><div class="ligne"><span class="grand-chiffre">' + n + '</span><span>' + (n > 1 ? 'jours avant le départ' : 'jour avant le départ') +
        '<br><span class="doux petit">Arrivée à ' + esc(cal.etapes[0].etape.nom) + ' le ' + esc(dLong(cal.debut)) + '</span></span></div></div>';
    } else if (ici) {
      var e = ici.etape, h = heureLocale(e), jourN = Math.round((auj - cal.debut) / JOUR) + 1;
      html += '<div class="bloc bloc-heros"><p class="surtitre">Aujourd\'hui · jour ' + jourN + ' du voyage</p>' +
        '<h3 style="font-size:1.6rem;margin:0">' + esc(e.nom) + '</h3>' +
        '<p class="doux" style="margin:6px 0 0">' + drapeau({ id: e.paysReel }) + ' ' + esc(NOMS_PAYS_REEL[e.paysReel] || '') + (mg ? ' · jours de marge dans les environs' : '') +
        ' · jusqu\'au ' + esc(dJour(mg ? mg.finMarge : x.depart)) + '</p>' +
        (h ? '<p style="margin:10px 0 0">🕐 Il est <b>' + esc(h.heure) + '</b> là-bas' + (h.ecart ? ' (' + Math.abs(h.ecart) + ' h de ' + (h.ecart < 0 ? 'moins' : 'plus') + ' qu\'en France)' : '') + '</p>' : '') +
        '<div class="progression"><span style="width:' + Math.round((auj - cal.debut) / (cal.fin - cal.debut) * 100) + '%"></span></div></div>';
      if (x && x.activites.length) html += '<div class="bloc"><p class="surtitre">Au programme ici</p><p style="margin:0">' + esc(x.activites.map(function (a) { return a.nom; }).join(' · ')) + '</p>' +
        '<div class="boutons"><button class="bouton" data-fiche="' + esc(e.id) + '">En savoir plus</button><a class="bouton" href="' + esc(lienMaps(e.lat, e.lng)) + '" target="_blank" rel="noopener noreferrer">Voir sur Maps</a></div></div>';
    } else {
      html += '<div class="bloc bloc-heros"><p class="surtitre">Voyage terminé</p><h3 style="margin:0">Ils sont rentrés !</h3></div>';
    }
    var suite = cal.etapes.filter(function (y) { return y.arrivee > auj; }).slice(0, 5);
    if (suite.length) html += '<div class="bloc"><p class="surtitre">Ensuite</p><ul class="fil-jour">' + suite.map(function (y) {
      var t = y.etape.trajet;
      return '<li><span class="fil-ico" aria-hidden="true">' + (t ? esc(((MODES[(t.modes || [])[0]] || {}).ico) || '📍') : '📍') + '</span><span class="petit"><b>' + esc(y.etape.nom) + '</b> · ' + esc(NOMS_PAYS_REEL[y.etape.paysReel] || '') +
        '<br><span class="doux">' + esc(dJour(y.arrivee)) + ' → ' + esc(dJour(y.depart)) + '</span></span></li>';
    }).join('') + '</ul></div>';
    html += '<div class="bloc"><p class="surtitre">Le voyage</p><p style="margin:0">' + esc(dCourt(cal.debut)) + ' → ' + esc(dCourt(cal.fin)) + ' · ' + jours(Math.round((cal.fin - cal.debut) / JOUR)) + ' · ' + pluriel(cal.etapes.length, 'étape') + '</p>' +
      frise(cal, auj) + '<p style="margin:10px 0 0">Retour en France prévu le <b>' + esc(dLong(cal.fin)) + '</b>.</p>' +
      '<div class="boutons"><a class="bouton plein" href="#carte">Voir la carte</a><a class="bouton" href="#etapes">Toutes les étapes</a></div></div>';
    html += '<p class="petit doux">Dates prévues, qui peuvent changer en cours de route' + (planEnvoyeLe ? ' · programme envoyé le ' + esc(dCourt(versDate(planEnvoyeLe))) : '') +
      (estInvite ? '. Mise à jour automatique.' : '. Demandez-leur un nouveau lien pour avoir la dernière version.') + '</p>';
    if (estInvite) html += '<div class="bloc ligne entre"><span><b>👀 Compte invité</b><br><span class="petit doux">Lecture seule : rien ne peut être modifié.</span></span><button type="button" class="bouton-lien" data-sync="deconnexion">Se déconnecter</button></div>';
    $('#proches').innerHTML = html;
  }

  /* ---------- Le voyage en chiffres ---------- */
  function rendreBilan() {
    var cal = calendrier(), auj = aujourdhui(), E = cal.etapes;
    var enVoyage = auj >= cal.debut, fini = auj >= cal.fin;
    var km = 0, kmFaits = 0, parMode = {}, nbTrajets = {};
    E.forEach(function (x, i) {
      if (i === 0) return;
      var d = distanceKm(E[i - 1].etape, x.etape), mode = ((x.etape.trajet && x.etape.trajet.modes) || ['autre'])[0];
      km += d; parMode[mode] = (parMode[mode] || 0) + d; nbTrajets[mode] = (nbTrajets[mode] || 0) + 1;
      if (auj >= x.arrivee) kmFaits += d;
    });
    var vols = donnees.vols || {}, kmVols = 0;
    ['aller', 'retour'].forEach(function (k) { var pts = (vols[k] || {}).points || []; for (var i = 1; i < pts.length; i++) kmVols += distanceKm(pts[i - 1], pts[i]); });
    var haut = E.slice().sort(function (a, b) { return (b.etape.altitude || 0) - (a.etape.altitude || 0); })[0];
    var sud = E.slice().sort(function (a, b) { return a.etape.lat - b.etape.lat; })[0], nord = E.slice().sort(function (a, b) { return b.etape.lat - a.etape.lat; })[0];
    var longue = E.slice().sort(function (a, b) { return b.total - a.total; })[0];
    var nbActs = E.reduce(function (s, x) { return s + x.activites.length; }, 0);
    var etapesFaites = E.filter(function (x) { return auj >= x.arrivee; }).length;
    var joursTotal = Math.round((cal.fin - cal.debut) / JOUR), joursFaits = Math.max(0, Math.min(joursTotal, Math.round((auj - cal.debut) / JOUR) + 1));
    function rond(n) { return fmtEntier.format(Math.round(n / 10) * 10); }
    function tuile(ico, chiffre, texte) { return '<div class="tuile"><span class="ico" aria-hidden="true">' + ico + '</span><b>' + chiffre + '</b><span class="petit doux">' + texte + '</span></div>'; }

    var html = '<div class="bloc bloc-heros"><p class="surtitre">' + (fini ? 'Le voyage en chiffres' : (enVoyage ? 'Jusqu\'ici' : 'Ce qui vous attend')) + '</p>' +
      '<p class="grand-chiffre" style="font-size:2.2rem">' + rond(enVoyage && !fini ? kmFaits : km) + ' km</p>' +
      '<p class="doux" style="margin:8px 0 0">' + (enVoyage && !fini ? 'parcourus sur ' + rond(km) + ' km prévus · jour ' + joursFaits + ' sur ' + joursTotal
        : 'entre les étapes, à vol d\'oiseau · ' + jours(joursTotal)) + '</p>' +
      (enVoyage && !fini ? '<div class="progression"><span style="width:' + Math.round(kmFaits / Math.max(1, km) * 100) + '%"></span></div>' : '') + '</div>';

    html += '<div class="tuiles">' +
      tuile('📍', (enVoyage && !fini ? etapesFaites + ' / ' : '') + E.length, 'étapes') +
      tuile('🗓️', (enVoyage && !fini ? joursFaits + ' / ' : '') + joursTotal, 'jours de voyage') +
      tuile('🎟️', nbActs, 'activités prévues') +
      tuile('⛰️', (haut.etape.altitude || 0).toLocaleString('fr-FR') + ' m', 'point le plus haut : ' + esc(haut.etape.nom)) +
      tuile('🧭', Math.abs(sud.etape.lat).toFixed(1).replace('.', ',') + '° S', 'le plus au sud : ' + esc(sud.etape.nom)) +
      tuile('🌎', rond(distanceKm(sud.etape, nord.etape)) + ' km', 'du sud au nord : ' + esc(sud.etape.nom) + ' → ' + esc(nord.etape.nom)) +
      tuile('🛋️', jours(longue.total), 'la plus longue étape : ' + esc(longue.etape.nom)) +
      (kmVols ? tuile('✈️', rond(kmVols) + ' km', 'en vols depuis et vers la France') : '') + '</div>';

    // Transports
    html += '<div class="bloc"><p class="surtitre">Sur la route</p>' + Object.keys(parMode).sort(function (a, b) { return parMode[b] - parMode[a]; }).map(function (m) {
      var M = MODES[m] || { ico: '📍', nom: 'Autre' };
      return '<div style="margin-top:10px"><div class="ligne entre"><span>' + M.ico + ' <b>' + esc(M.nom) + '</b> <span class="doux petit">· ' + pluriel(nbTrajets[m], 'trajet') + '</span></span><span class="petit">' + rond(parMode[m]) + ' km</span></div>' +
        '<div class="jauge"><span style="width:' + Math.round(parMode[m] / km * 100) + '%;background:var(--accent)"></span></div></div>';
    }).join('') + '<p class="petit doux" style="margin:12px 0 0">Distances en ligne droite entre les étapes : les routes réelles sont plus longues.</p></div>';

    // Argent
    var b = calculBudget(), nb = b.personnes, depense = depenses.reduce(function (s, d) { return s + d.eur; }, 0);
    html += '<div class="bloc"><p class="surtitre">Argent</p>' +
      '<div class="ligne entre" style="margin-top:8px"><span>Budget prévu par personne</span><b>' + euros(b.total[0]) + ' à ' + euros(b.total[1]) + '</b></div>' +
      '<div class="ligne entre" style="margin-top:8px"><span>Dépensé par personne</span><b>' + (depenses.length ? eurosPrecis(depense / nb) : 'rien de noté') + '</b></div>' +
      (depenses.length ? '<div class="jauge' + (depense / nb > b.total[1] ? ' depasse' : '') + '"><span style="width:' + Math.min(100, Math.round(depense / nb / b.total[1] * 100)) + '%"></span></div>' +
        (function () {
          var g = depenses.slice().sort(function (x, y) { return y.eur - x.eur; })[0];
          return '<p class="petit doux" style="margin:10px 0 0">Plus grosse dépense : ' + esc(g.note || catDepense(g.cat)[2]) + ', ' + eurosPrecis(g.eur) + ' le ' + esc(dCourt(versDate(g.date))) + '.</p>';
        })() : '') + '</div>';

    // Journal
    var pages = Object.keys(journal).sort();
    if (pages.length) {
      var notees = pages.filter(function (d) { return journal[d].humeur; });
      var moyenne = notees.length ? notees.reduce(function (s, d) { return s + (+journal[d].humeur); }, 0) / notees.length : 0;
      var top = notees.filter(function (d) { return String(journal[d].humeur) === '5'; }).slice(-5).reverse();
      html += '<div class="bloc"><p class="surtitre">Journal de bord</p>' +
        '<p style="margin:6px 0 0"><b>' + pluriel(pages.length, 'page') + '</b> écrite' + (pages.length > 1 ? 's' : '') +
        (moyenne ? ' · humeur moyenne ' + (humeur(Math.round(moyenne)) || [0, ''])[1] : '') + '</p>' +
        (top.length ? '<p class="surtitre" style="margin-top:14px">Les meilleures journées</p>' + top.map(function (d) {
          var x = situer(versDate(d), cal), t = journal[d].texte || '';
          return '<p class="petit" style="margin:6px 0 0">😍 <b>' + esc(dCourt(versDate(d))) + (x.etape ? ' · ' + esc(x.etape.etape.nom) : '') + '</b>' +
            (t ? '<br><span class="doux">' + esc(t.length > 120 ? t.slice(0, 120) + '…' : t) + '</span>' : '') + '</p>';
        }).join('') : '') + '</div>';
    }
    $('#bilan').innerHTML = html;
  }

  /* ---------- Menu « Plus » ---------- */
  function rendrePlus() {
    var l = listeAFaire();
    var nbFaits = l.filter(function (a) { return a.coche; }).length;
    var aD = nbPropositionsADecider();
    var sac = listeBagages().reduce(function (t, c) { return t.concat(c.items); }, []);
    var nbSac = sac.filter(function (i) { return bagages.coches[i.id]; }).length;
    var totalDepense = depenses.reduce(function (s, d) { return s + d.eur; }, 0);
    var nbPages = Object.keys(journal).length;
    var groupes = [
      ['Préparer', [
        ['#afaire', '✅', 'À faire', nbFaits + ' sur ' + l.length + ' faits : réservations, billets, locations…'],
        ['#hebergements', '🛏️', 'Hébergements', (function () {
          var lh = donnees.etapes.filter(function (e) { return e.id !== 'sud-lipez'; });
          return lh.filter(function (e) { return hebRegle(heb(e).statut); }).length + ' sur ' + lh.length + ' étapes réservées';
        })()],
        ['#calendrier', '🗓️', 'Calendrier', 'Le voyage mois par mois'],
        ['#bagages', '🎒', 'Bagages', nbSac + ' sur ' + sac.length + ' dans le sac'],
        ['#propositions', '💡', 'Propositions', aD ? pluriel(aD, 'idée') + ' à décider' : 'Tout est décidé'],
        ['#logistique', '📄', 'Doc logistique', docLogistique() ? 'Le Google Doc du voyage, lié et partagé' : 'Lier votre Google Doc (Drive) à l’appli'],
        ['#conseils', '🧭', 'Conseils', pluriel((donnees.conseils || []).length, 'fiche') + ' : santé, argent, équipement…']
      ]],
      ['Argent', [
        ['#budget', '💶', 'Budget prévu', (function () { var b = calculBudget(); return euros(b.total[0]) + ' à ' + euros(b.total[1]) + ' par personne'; })()],
        ['#depenses', '🧾', 'Dépenses réelles', depenses.length ? eurosPrecis(totalDepense) + ' · ' + pluriel(depenses.length, 'dépense') : 'À noter au fur et à mesure'],
        ['#devises', '💱', 'Convertisseur', 'Pesos, bolivianos, soles ↔ euros, même hors ligne']
      ]],
      ['Pendant le voyage', [
        ['#resas', '🎫', 'Réservations', (donnees.reservations || []).length ? pluriel(donnees.reservations.length, 'réservation') : 'Aucune pour l\'instant'],
        ['#pays', '🌎', 'Fiches pays', 'Monnaie, heure, prises, urgences, règles d\'entrée'],
        ['#urgence', '🆘', 'Infos d\'urgence', 'Numéros sur place et vos numéros utiles, hors ligne'],
        ['#journal', '📓', 'Journal de bord', nbPages ? pluriel(nbPages, 'page') : 'Une note et une humeur par jour'],
        ['#bilan', '🏆', 'Le voyage en chiffres', 'Kilomètres, altitude, transports, budget, meilleures journées']
      ]]
    ];
    $('#carte-sync').innerHTML = sync.token && !sync.aChanger
      ? '<div class="bloc ligne entre"><span><b>🔄 Synchronisation active</b><br><span class="petit doux">Connecté en tant que ' + esc(sync.nom) + '</span></span><button type="button" class="bouton-lien" data-sync="deconnexion">Se déconnecter</button></div>'
      : '<div class="bloc ligne entre"><span><b>🔄 Synchronisation</b><br><span class="petit doux">Partagez dates, activités et cases cochées entre vos téléphones</span></span><button type="button" class="bouton plein" data-sync="ouvrir">Se connecter</button></div>';
    function bouton(id, ico, titre, sous) {
      return '<button type="button" id="' + id + '"><span class="ico" aria-hidden="true">' + ico + '</span><span><b>' + esc(titre) + '</b><span class="petit doux">' + esc(sous) + '</span></span></button>';
    }
    $('#menu-plus').innerHTML = groupes.map(function (g) {
      return '<h3 class="categorie">' + esc(g[0]) + '</h3>' + g[1].map(function (i) {
        return '<a href="' + i[0] + '"><span class="ico" aria-hidden="true">' + i[1] + '</span><span><b>' + esc(i[2]) + '</b><span class="petit doux">' + esc(i[3]) + '</span></span><span class="chevron" aria-hidden="true">›</span></a>';
      }).join('');
    }).join('') +
      '<h3 class="categorie">Outils</h3>' +
      bouton('agenda', '📅', 'Ajouter à l\'agenda', 'Fichier avec les étapes, les vols et les réservations') +
      '<a href="#horsligne"><span class="ico" aria-hidden="true">📶</span><span><b>Prêt pour le hors-ligne ?</b><span class="petit doux">À vérifier avant une zone sans réseau</span></span><span class="chevron" aria-hidden="true">›</span></a>' +
      bouton('lien-proches', '👨‍👩‍👧', 'Lien de suivi pour les proches', 'Une page « où sont-ils ? » en lecture seule, avec le programme du moment') +
      bouton('partager', '📲', 'Partager l\'appli', 'Envoyer le lien pour l\'installer sur un autre téléphone') +
      bouton('sauvegarder', '💾', 'Sauvegarder mes données', 'Cases cochées, dépenses, journal, notes : une copie en fichier') +
      '<label class="bouton-menu"><span class="ico" aria-hidden="true">♻️</span><span><b>Restaurer une sauvegarde</b><span class="petit doux">Reprendre les données d\'un fichier de sauvegarde</span></span>' +
      '<input type="file" id="restaurer" accept="application/json,.json" class="sr-only"></label>';
  }
  /* ---------- Doc logistique : un Google Doc (ou tout lien Drive) lié à l'appli, synchronisé ---------- */
  var CLE_DOC = 'voyage-doc-logistique-v1';
  function docLogistique() { return lire(CLE_DOC, null); }
  function poserDoc(v) { try { if (v) localStorage.setItem(CLE_DOC, JSON.stringify(v)); else localStorage.removeItem(CLE_DOC); } catch (e) { /* ignoré */ } }
  // Adresse d'aperçu intégrable pour un Google Doc / Sheet / Slides / fichier Drive
  function apercuDoc(u) {
    var m = u.match(/docs\.google\.com\/document\/d\/e\/([\w-]+)\/pub/);
    if (m) return 'https://docs.google.com/document/d/e/' + m[1] + '/pub?embedded=true';
    m = u.match(/docs\.google\.com\/(document|spreadsheets|presentation)\/d\/([\w-]+)/);
    if (m) return 'https://docs.google.com/' + m[1] + '/d/' + m[2] + '/' + (m[1] === 'presentation' ? 'embed' : 'preview');
    m = u.match(/drive\.google\.com\/file\/d\/([\w-]+)/);
    if (m) return 'https://drive.google.com/file/d/' + m[1] + '/preview';
    return null;
  }
  function rendreLogistique() {
    var u = docLogistique(), ap = u && apercuDoc(u);
    var form = '<div class="bloc"><label class="champ">Lien du document (Google Docs, Drive…)<input type="url" id="doc-lien" autocomplete="off" placeholder="https://docs.google.com/document/d/…" value="' + esc(u || '') + '"></label>' +
      '<div class="act-boutons"><button type="button" class="bouton plein" data-doc="sauver">' + (u ? 'Changer le lien' : 'Lier le document') + '</button>' +
      (u ? '<button type="button" class="bouton danger" data-doc="retirer">Retirer</button>' : '') + '</div>' +
      '<p class="petit doux" style="margin:8px 0 0">Dans Google Docs : <b>Partager</b> → « Tous les utilisateurs disposant du lien » (Lecteur ou Éditeur), puis <b>Copier le lien</b> et collez-le ici. Le lien est synchronisé avec les autres téléphones.</p></div>';
    $('#logistique').innerHTML = u
      ? '<div class="bloc ligne entre"><span><b>📄 Document lié</b><br><span class="petit doux">Ouvrez-le dans l’appli Google Docs pour le modifier</span></span>' +
        '<a class="bouton plein" href="' + esc(u) + '" target="_blank" rel="noopener">Ouvrir ↗</a></div>' +
        (ap ? '<div class="doc-apercu"><iframe src="' + esc(ap) + '" title="Aperçu du document logistique" loading="lazy"></iframe></div>' +
          '<p class="petit doux">Aperçu en lecture (il faut du réseau). Si une page de connexion s’affiche, vérifiez le partage « Tous les utilisateurs disposant du lien ».</p>' : '') +
        '<details class="act-modif"><summary>🔗 Changer ou retirer le lien</summary>' + form + '</details>'
      : '<p class="intro">Liez ici le document où vous détaillez la logistique (celui commencé avec Gemini) : il sera à portée de main pour vous deux, avec un aperçu.</p>' + form;
  }
  function majPastille() {
    var n = nbPropositionsADecider(), p = $('#nb-propositions');
    p.textContent = n; p.hidden = !n;
    p.setAttribute('aria-label', pluriel(n, 'proposition') + ' à décider');
  }

  /* ---------- Carte ---------- */
  function initCarte() {
    if (carte || typeof L === 'undefined') {
      if (typeof L === 'undefined') $('#carte-etat').textContent = 'La carte n\'a pas pu se charger. Ouvrez l\'appli une fois avec du réseau.';
      return;
    }
    carte = L.map('carte', { zoomControl: true, attributionControl: true });
    L.tileLayer(TUILES, {
      maxZoom: 18, crossOrigin: '',
      // OpenStreetMap refuse les tuiles demandées sans l'adresse du site.
      referrerPolicy: 'strict-origin-when-cross-origin',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(carte);

    var cal = calendrier();
    dessinerFrontieres();

    // Pastilles d'icônes (bus, avion, voiture…) au milieu des trajets, au-dessus des lignes mais sous les étapes
    carte.createPane('icones-trajets').style.zIndex = 550;

    // Un tracé par trajet : les vraies routes de data/routes.json, sinon une ligne droite (avion, ordre des étapes modifié).
    var coucheTrajets = L.layerGroup().addTo(carte);
    dessinerTrajets(cal, coucheTrajets, {});
    fetch('data/routes.json').then(function (r) { return r.json(); }).then(function (routes) {
      coucheTrajets.clearLayers();
      dessinerTrajets(cal, coucheTrajets, routes);
    }).catch(function () { /* les lignes droites restent */ });

    // Les étapes numérotées passent toujours au-dessus des centres d'intérêt (mais sous les étiquettes et les bulles)
    carte.createPane('etapes').style.zIndex = 620;

    coucheActivites = L.layerGroup();
    coucheParcours = L.layerGroup();
    parcoursCarte = []; secteur = null;
    cal.etapes.forEach(function (x) {
      var e = x.etape, p = paysDe(e.pays);
      var m = L.marker([e.lat, e.lng], {
        pane: 'etapes',
        title: x.num + '. ' + e.nom,
        icon: L.divIcon({ className: '', html: '<span class="marqueur" style="background:' + esc(p.couleur) + '">' + x.num + '</span>', iconSize: [30, 30], iconAnchor: [15, 15] })
      }).addTo(carte);
      m.on('click', function () { ouvrirFiche(e.id); });
      marqueurs[e.id] = m;

      // Randos et trajets d'une étape (El Chaltén, El Calafate) : une couleur par jour
      if (e.parcours) parcoursCarte.push({ e: e, a: null, nom: e.nom, pas: e.parcours, parJour: true });
      (e.activites || []).forEach(function (a) {
        if (a.parcours) parcoursCarte.push({ e: e, a: a, nom: a.nom, pas: a.parcours });
        if (typeof a.lat !== 'number') return;
        var coul = activiteChoisie(a) ? '#2f7a45' : (a.statut === 'suggestion' ? '#6d4ea0' : '#c08a12');
        L.marker([a.lat, a.lng], {
          title: a.nom,
          icon: L.divIcon({ className: '', html: '<span class="point-activite" style="background:' + coul + '">★</span>', iconSize: [24, 24], iconAnchor: [12, 12] })
        }).bindTooltip(esc(a.nom), { permanent: true, direction: 'right', offset: [12, 0], className: 'etiquette' }).bindPopup('<b>' + esc(a.nom) + '</b><br><span>' + esc(STATUTS[a.statut] || '') + ' · ' + esc(e.nom) + '</span><br>' +
          '<button class="bouton" data-fiche="' + esc(e.id) + '">Voir l\'étape</button>').addTo(coucheActivites);
      });
    });
    coucheActivites.addTo(carte);
    carte.createPane('services').style.zIndex = 540; // sous les temps de trajet
    coucheServices = L.layerGroup().addTo(carte);
    dessinerServices();
    dessinerParcours();

    // Les noms des points d'intérêt s'affichent dès qu'on zoome un peu.
    function etiquettes() {
      carte.getContainer().classList.toggle('sans-etiquettes', carte.getZoom() < 8);
      carte.getContainer().classList.toggle('icones-petites', carte.getZoom() <= 4);
      // Vue de loin : centres d'intérêt réduits à de petits points pour laisser lire les numéros d'étape
      carte.getContainer().classList.toggle('points-petits', carte.getZoom() <= 6);
      // Essence, eau, vidange : cachés de très loin, simples points ensuite, puis icônes
      carte.getContainer().classList.toggle('services-caches', carte.getZoom() <= 4);
      carte.getContainer().classList.toggle('services-loin', carte.getZoom() <= 7);
      majParcours();
    }
    carte.on('zoomend', etiquettes);
    carte.on('moveend', majParcours);

    var legende = L.control({ position: 'bottomleft' });
    legende.onAdd = function () {
      var d = L.DomUtil.create('div', 'legende');
      d.innerHTML = '<span><i style="background:#2f7a45"></i>Prévu</span><span><i style="background:#c08a12"></i>Option</span><span><i style="background:#6d4ea0"></i>Suggestion</span>';
      return d;
    };
    legende.addTo(carte);

    vueEnsemble();
    etiquettes();
    // Les arcs des vols se dessinent une fois la carte positionnée (Leaflet a besoin d'une vue)
    dessinerVols();
  }
  var coucheServices = null, servicesMasques = {};
  function dessinerServices() {
    coucheServices.clearLayers();
    ((donnees.van && donnees.van.points) || []).forEach(function (p) {
      var vus = p.types.filter(function (s) { return !servicesMasques[s]; });
      if (!vus.length) return;
      L.marker([p.lat, p.lng], {
        pane: 'services', title: p.nom,
        icon: L.divIcon({ className: '', html: '<span class="point-van ' + vus[vus.length - 1] + (p.source === 'aconfirmer' ? ' a-confirmer' : '') + '">' +
          vus.map(function (s) { return SERVICES[s][0]; }).join('') + '</span>', iconSize: [0, 0] })
      }).bindPopup('<b>' + esc(p.nom) + '</b><br>' + nomsServices(p) + (p.texte ? '<br>' + esc(p.texte) : '') +
        '<br><span>' + SOURCES_SERVICE[p.source] + '</span><br>' + lienService(p)).addTo(coucheServices);
    });
  }
  function dessinerTrajets(cal, couche, routes) {
    cal.etapes.forEach(function (x, i) {
      if (i === 0) return;
      var a = cal.etapes[i - 1].etape, b = x.etape, t = b.trajet || { modes: [], statut: 'propose' };
      var route = routes[a.id + '>' + b.id];
      var morceaux = route || [{ mode: (t.modes || [])[0], pts: [[a.lat, a.lng], [b.lat, b.lng]] }];
      var sur = t.statut === 'choisi' || t.statut === 'reserve';
      var popupTrajet = '<b>' + icones(t) + ' ' + esc(a.nom) + ' → ' + esc(b.nom) + '</b><br>' + (t.km ? '<b>' + esc(dureeTrajet(t)) + '</b><br>' : '') + esc(t.resume || 'Trajet à définir') +
        '<br><span>' + esc(STATUTS_TRAJET[t.statut] || '') + (route ? ' · tracé indicatif' : '') + '</span>';
      var tous = [];
      morceaux.forEach(function (s) {
        var m = MODES[s.mode] || { couleur: '#6b7280', tirets: '4 6' };
        tous = tous.concat(s.pts);
        L.polyline(s.pts, { color: m.couleur, weight: sur ? 5 : 4, opacity: sur ? 1 : .85, dashArray: m.tirets, interactive: false }).addTo(couche);
        // Zone de clic plus large, invisible, pour le doigt.
        L.polyline(s.pts, { color: '#000', weight: 22, opacity: 0 }).bindPopup(popupTrajet).addTo(couche);
      });
      // Pastille avec l'icône du moyen de transport, à mi-chemin du tracé
      if ((t.modes || []).length && (a.lat !== b.lat || a.lng !== b.lng)) {
        var m1 = MODES[t.modes[0]] || { couleur: '#6b7280' };
        L.marker(milieuTrace(tous), {
          pane: 'icones-trajets', title: nomsModes(t) + ' : ' + a.nom + ' → ' + b.nom,
          icon: L.divIcon({ className: '', html: '<span class="pastille-trajet" style="border-color:' + m1.couleur + '">' + icones(t) + (t.duree ? '<b class="temps-trajet">' + esc(t.duree) + '</b>' : '') + '</span>', iconSize: [0, 0] })
        }).bindPopup(popupTrajet).addTo(couche);
      }
    });
  }
  function milieuTrace(pts) {
    var longueurs = [], total = 0;
    for (var i = 1; i < pts.length; i++) {
      var d = distanceKm({ lat: pts[i - 1][0], lng: pts[i - 1][1] }, { lat: pts[i][0], lng: pts[i][1] });
      longueurs.push(d); total += d;
    }
    var reste = total / 2;
    for (var j = 0; j < longueurs.length; j++) {
      if (reste <= longueurs[j]) {
        var f = longueurs[j] ? reste / longueurs[j] : 0;
        return [pts[j][0] + (pts[j + 1][0] - pts[j][0]) * f, pts[j][1] + (pts[j + 1][1] - pts[j][1]) * f];
      }
      reste -= longueurs[j];
    }
    return pts[0];
  }

  /* Frontières des pays du voyage (data/frontieres.geojson) et nom en grand.
     Couleur et position du nom : champs "couleur" et "etiquette" du pays dans voyage.json. */
  var PAYS_PAR_DEFAUT = {
    perou: { nom: 'Pérou', couleur: '#c8102e', etiquette: [-6.6, -74.4] },
    bolivie: { nom: 'Bolivie', couleur: '#2e7d32', etiquette: [-16.8, -64.6] },
    chili: { nom: 'Chili', couleur: '#1565c0', etiquette: [-24.5, -69.6] },
    argentine: { nom: 'Argentine', couleur: '#8e24aa', etiquette: [-35.5, -65] }
  };
  function dessinerFrontieres() {
    carte.createPane('frontieres').style.zIndex = 350;
    carte.createPane('nomsPays').style.zIndex = 380;
    carte.getPane('nomsPays').style.pointerEvents = 'none';

    fetch('data/frontieres.geojson').then(function (r) { return r.json(); }).then(function (geo) {
      geo.features.forEach(function (f) {
        var id = f.properties.pays;
        var p = donnees.pays.filter(function (x) { return x.id === id; })[0] || {};
        var d = PAYS_PAR_DEFAUT[id] || {};
        var couleur = p.couleur || d.couleur || '#1f5f66';
        L.geoJSON(f, {
          pane: 'frontieres', interactive: false,
          style: { color: couleur, weight: 3, opacity: .9, fillColor: couleur, fillOpacity: .07 }
        }).addTo(carte);
        var pos = p.etiquette || d.etiquette;
        if (pos) {
          L.marker(pos, {
            pane: 'nomsPays', interactive: false, keyboard: false,
            icon: L.divIcon({ className: '', html: '<span class="nom-pays" style="color:' + esc(couleur) + '">' + esc(d.nom || p.nom || f.properties.nom) + '</span>', iconSize: [0, 0] })
          }).addTo(carte);
        }
      });
    }).catch(function () { /* pas de frontières : la carte reste utilisable */ });

    function tailleNoms() {
      var z = carte.getZoom(), c = carte.getContainer();
      c.classList.toggle('noms-petits', z <= 4);
      c.classList.toggle('noms-caches', z >= 9);
    }
    carte.on('zoomend', tailleNoms);
    tailleNoms();
  }

  /* Vols internationaux : arcs en pointillés depuis et vers la France */
  var coucheVols = null;
  function arc(a, b) {
    // Courbe de Bézier entre deux aéroports, légèrement bombée, pour évoquer un trajet aérien
    var lat1 = a.lat, lng1 = a.lng, lat2 = b.lat, lng2 = b.lng;
    var mlat = (lat1 + lat2) / 2, mlng = (lng1 + lng2) / 2;
    var dlat = lat2 - lat1, dlng = lng2 - lng1;
    var k = 0.18;
    var clat = mlat + dlng * k, clng = mlng - dlat * k;
    var pts = [];
    for (var i = 0; i <= 40; i++) {
      var t = i / 40, u = 1 - t;
      pts.push([u * u * lat1 + 2 * u * t * clat + t * t * lat2, u * u * lng1 + 2 * u * t * clng + t * t * lng2]);
    }
    return pts;
  }
  function dessinerVols() {
    var vols = donnees.vols;
    if (!vols) return;
    coucheVols = L.layerGroup();
    var cal = calendrier();
    [['aller', cal.debut + ((vols.aller && vols.aller.decalage) || 0) * JOUR], ['retour', cal.fin]].forEach(function (v) {
      var vol = vols[v[0]];
      if (!vol || !vol.points || vol.points.length < 2) return;
      var popup = '<b>✈️ ' + esc(vol.titre) + '</b><br>' + esc(dLong(v[1])) + '<br><span>' + esc(vol.duree || '') + '</span>';
      for (var i = 0; i < vol.points.length - 1; i++) {
        var seg = arc(vol.points[i], vol.points[i + 1]);
        L.polyline(seg, { color: '#2b6cb0', weight: 3, opacity: .9, dashArray: '2 8', lineCap: 'round', interactive: false }).addTo(coucheVols);
        L.polyline(seg, { color: '#000', weight: 22, opacity: 0 }).bindPopup(popup).addTo(coucheVols);
        // Avion au milieu de chaque arc
        L.marker(seg[20], { pane: 'icones-trajets', title: vol.titre,
          icon: L.divIcon({ className: '', html: '<span class="pastille-trajet" style="border-color:#2b6cb0">✈️</span>', iconSize: [0, 0] })
        }).bindPopup(popup).addTo(coucheVols);
      }
      vol.points.forEach(function (p) {
        // Escale (Buenos Aires) : petit avion pour montrer d'où part le vol intérieur
        if (p.nom === 'Buenos Aires') {
          L.marker([p.lat, p.lng], { title: 'Escale : Buenos Aires',
            icon: L.divIcon({ className: '', html: '<span class="marqueur marqueur-vol petit-vol">✈</span>', iconSize: [24, 24], iconAnchor: [12, 12] })
          }).bindPopup('<b>✈️ Escale à Buenos Aires</b><br>' + esc(vol.details || '')).addTo(coucheVols);
          return;
        }
        if (p.nom !== 'Paris' || v[0] !== 'aller') return;
        L.marker([p.lat, p.lng], {
          title: 'France',
          icon: L.divIcon({ className: '', html: '<span class="marqueur marqueur-vol">✈</span>', iconSize: [30, 30], iconAnchor: [15, 15] })
        }).bindPopup('<b>✈️ France (Paris)</b><br>Départ le ' + esc(dLong(cal.debut + ((vols.aller && vols.aller.decalage) || 0) * JOUR)) +
          '<br>Retour le ' + esc(dLong(cal.fin))).addTo(coucheVols);
      });
    });
    coucheVols.addTo(carte);
  }
  /* Position du téléphone sur la carte (fonctionne aussi sans réseau, grâce au GPS). */
  var marqueurPosition = null;
  function localiser() {
    var etat = $('#carte-etat');
    if (!carte) return;
    if (!navigator.geolocation) { etat.textContent = 'Ce téléphone ne donne pas sa position.'; return; }
    etat.textContent = 'Recherche de votre position…';
    carte.once('locationfound', function (ev) {
      etat.textContent = '';
      if (marqueurPosition) carte.removeLayer(marqueurPosition);
      marqueurPosition = L.layerGroup([
        L.circle(ev.latlng, { radius: ev.accuracy, color: '#1a73e8', weight: 1, fillOpacity: .12, interactive: false }),
        L.circleMarker(ev.latlng, { radius: 8, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1 }).bindPopup('Vous êtes ici')
      ]).addTo(carte);
    });
    carte.once('locationerror', function () {
      etat.textContent = 'Position introuvable : autorisez la localisation pour ce site.';
      setTimeout(function () { etat.textContent = ''; }, 5000);
    });
    carte.locate({ setView: true, maxZoom: 12, enableHighAccuracy: true, timeout: 15000 });
  }
  function vueEnsemble() {
    if (!carte) return;
    var pts = donnees.etapes.map(function (e) { return [e.lat, e.lng]; });
    carte.fitBounds(pts, { padding: [40, 40] });
  }

  /* Pré-chargement léger des fonds de carte autour des étapes et activités.
     Volume volontairement limité, conformément aux règles d'OpenStreetMap. */
  function tuile(lat, lng, z) {
    var n = Math.pow(2, z);
    var x = Math.floor((lng + 180) / 360 * n);
    var r = lat * Math.PI / 180;
    var y = Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n);
    return [x, y];
  }
  function listeTuiles() {
    var vues = {};
    function ajouter(lat, lng, z, rayon) {
      var t = tuile(lat, lng, z);
      for (var dx = -rayon; dx <= rayon; dx++) for (var dy = -rayon; dy <= rayon; dy++) {
        vues[z + '/' + (t[0] + dx) + '/' + (t[1] + dy)] = 1;
      }
    }
    donnees.etapes.forEach(function (e) {
      for (var z = 5; z <= 7; z++) ajouter(e.lat, e.lng, z, 1);
      for (z = 8; z <= 13; z++) ajouter(e.lat, e.lng, z, 1);
      ajouter(e.lat, e.lng, 14, 2);
      (e.activites || []).forEach(function (a) {
        if (typeof a.lat === 'number') { ajouter(a.lat, a.lng, 11, 1); ajouter(a.lat, a.lng, 13, 1); }
      });
    });
    return Object.keys(vues).map(function (k) {
      var p = k.split('/');
      return TUILES.replace('{z}', p[0]).replace('{x}', p[1]).replace('{y}', p[2]);
    });
  }
  function prechargerCarte(surProgres) {
    // surProgres : fonction recevant le texte d'avancement (écran « hors-ligne ») ; sinon le bandeau de la carte
    var etat = surProgres ? { set textContent(v) { surProgres(v); } } : $('#carte-etat');
    if (!navigator.onLine) { etat.textContent = 'Pas de réseau : réessayez en wifi.'; return; }
    if (!('caches' in window)) { etat.textContent = 'Ce navigateur ne permet pas la carte hors ligne.'; return; }
    var urls = listeTuiles();
    if (!confirm('Télécharger environ ' + urls.length + ' morceaux de carte (≈ ' + Math.round(urls.length * 0.02) + ' Mo) autour des étapes ? À faire en wifi.')) return;
    var fait = 0, erreurs = 0, i = 0, actifs = 0;
    caches.open('tuiles-prechargees-v2').then(function (cache) {
      function suivant() {
        if (i >= urls.length && actifs === 0) {
          etat.textContent = 'Carte hors ligne prête : ' + fait + ' morceaux enregistrés' + (erreurs ? ', ' + erreurs + ' échecs' : '') + '.';
          setTimeout(function () { etat.textContent = ''; }, 6000);
          return;
        }
        while (actifs < 2 && i < urls.length) {
          var url = urls[i++]; actifs++;
          (function (u) {
            cache.match(u).then(function (deja) {
              if (deja) return;
              return fetch(u, { mode: 'cors', referrerPolicy: 'strict-origin-when-cross-origin' }).then(function (rep) {
                // Image de blocage OSM : code 200 mais « no-cache ». On ne l'enregistre pas.
                if (rep.ok && !/no-cache|no-store/i.test(rep.headers.get('Cache-Control') || '')) return cache.put(u, rep);
                throw new Error();
              });
            }).then(function () { fait++; }, function () { erreurs++; }).then(function () {
              actifs--;
              etat.textContent = 'Téléchargement de la carte… ' + Math.round((fait + erreurs) / urls.length * 100) + ' %';
              suivant();
            });
          })(url);
        }
      }
      suivant();
    });
  }

  /* La carte occupe exactement l'espace entre l'en-tête et le menu du bas,
     quelle que soit leur hauteur réelle (titre sur deux lignes, encoche, etc.). */
  function ajusterCarte() {
    var haut = $('.entete').getBoundingClientRect().bottom;
    var bas = $('.onglets').getBoundingClientRect().top;
    $('#carte').style.height = Math.max(200, bas - haut) + 'px';
    if (carte) carte.invalidateSize();
  }
  window.addEventListener('resize', function () {
    if (!$('#vue-carte').hidden) ajusterCarte();
  });

  /* ---------- Navigation ---------- */
  var VUES = ['accueil', 'carte', 'etapes', 'planifier', 'plus', 'resas', 'conseils', 'propositions', 'afaire', 'budget', 'depenses', 'devises', 'bagages', 'journal', 'bilan', 'hebergements', 'calendrier', 'pays', 'urgence', 'horsligne', 'logistique', 'proches'];
  var VUES_PROCHES = ['proches', 'carte', 'etapes'];
  var SOUS_PLUS = ['resas', 'conseils', 'propositions', 'afaire', 'budget', 'depenses', 'devises', 'bagages', 'journal', 'bilan', 'hebergements', 'pays', 'urgence', 'horsligne', 'logistique'];
  var ONGLET_DE = { calendrier: 'planifier' };
  var RENDUS = {
    accueil: rendreAccueil, etapes: rendreEtapes, planifier: rendrePlanificateur, plus: rendrePlus, resas: rendreReservations,
    conseils: rendreConseils, propositions: rendrePropositions, afaire: rendreAFaire, budget: rendreBudget,
    depenses: rendreDepenses, devises: rendreDevises, bagages: rendreBagages, journal: rendreJournal, bilan: rendreBilan,
    hebergements: rendreHebergements, calendrier: rendreCalendrier, pays: rendrePays, urgence: rendreUrgence,
    horsligne: rendreHorsLigne, logistique: rendreLogistique, proches: rendreProches
  };
  function vueCourante() {
    var v = location.hash.replace('#', '') || 'accueil';
    if (modeProches) return VUES_PROCHES.indexOf(v) < 0 ? 'proches' : v;
    return VUES.indexOf(v) < 0 || v === 'proches' ? 'accueil' : v;
  }
  /* Après un changement (case cochée, durée modifiée) : redessiner l'écran affiché et la fiche ouverte, sans bouger. */
  function rafraichir() {
    var y = window.scrollY, v = vueCourante();
    if (RENDUS[v]) RENDUS[v]();
    window.scrollTo(0, y);
    majSousTitre();
    if (!modeProches) surveillerConflits();
    if (ficheOuverte && $('#fiche').open) ouvrirFiche(ficheOuverte, true);
  }
  function refocus(selecteur) {
    var el = (ficheOuverte && $('#fiche').querySelector(selecteur)) || $('#vue-' + vueCourante()).querySelector(selecteur);
    if (el) el.focus({ preventScroll: true });
  }

  /* Dans la liste des étapes, la puce de la section affichée est mise en avant. */
  var suiviPrevu = false;
  function suivreSection() {
    suiviPrevu = false;
    if (vueCourante() !== 'etapes') return;
    var barre = document.querySelector('#liste-etapes .barre-sections');
    if (!barre || barre.hidden) return;
    var seuil = barre.getBoundingClientRect().bottom + 40, actif = null;
    document.querySelectorAll('#liste-etapes [data-section-titre]').forEach(function (t) {
      if (!t.hidden && t.getBoundingClientRect().top <= seuil) actif = t.getAttribute('data-section-titre');
    });
    barre.querySelectorAll('.puce').forEach(function (b) {
      var oui = b.getAttribute('data-section') === actif;
      if (oui && !b.classList.contains('active')) {
        var d = b.parentNode;
        d.scrollLeft = b.offsetLeft - (d.clientWidth - b.offsetWidth) / 2;
      }
      b.classList.toggle('active', oui);
    });
  }
  window.addEventListener('scroll', function () {
    if (!suiviPrevu) { suiviPrevu = true; requestAnimationFrame(suivreSection); }
  }, { passive: true });

  function afficherVue() {
    var v = vueCourante();
    majSousTitre();
    majPastille();
    VUES.forEach(function (n) { $('#vue-' + n).hidden = n !== v; });
    var onglet = ONGLET_DE[v] || (SOUS_PLUS.indexOf(v) >= 0 ? 'plus' : v);
    document.querySelectorAll('.onglets a').forEach(function (a) {
      if (a.getAttribute('data-vue') === onglet) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    if (nbConflitsVus == null && !modeProches) surveillerConflits();
    if (v !== 'horsligne') progresHL = '';
    if (v !== 'journal') dateJournal = null;
    if (v !== 'pays') paysOuvert = null;
    if (RENDUS[v]) RENDUS[v]();
    if (v === 'devises' || v === 'depenses') majTaux(false);
    suivreSection();
    document.body.classList.toggle('sur-carte', v === 'carte');
    if (v === 'carte') {
      ajusterCarte();
      try { initCarte(); } catch (err) { $('#carte-etat').textContent = 'Erreur carte : ' + (err && err.message); throw err; }
      if (carte) setTimeout(function () { carte.invalidateSize(); }, 50);
    }
    if (v !== 'carte') window.scrollTo(0, 0);
  }

  function evenements() {
    document.addEventListener('click', function (ev) {
      var c = ev.target.closest('[data-fiche],[data-fermer],[data-carte],[data-parcours],[data-moins],[data-plus],[data-marge-moins],[data-marge-plus],[data-rab-moins],[data-rab-plus],[data-act-on],[data-act-off],[data-onglet-fiche],[data-copier],[data-filtre],[data-section],[data-sync],[data-pg-haut],[data-pg-bas],[data-creer-jour],[data-act-sauver],[data-act-retablir],[data-doc],[data-idee],[data-jour-ajout],[data-jour-suppr],[data-ap-suppr],[data-ee-reset],[data-aller-section],[data-service],#plan-copier,#plan-reset,#bouton-activites,#bouton-ensemble,#bouton-hors-ligne,#bouton-position,#afaire-masquer,#partager,#agenda,#sauvegarder,#taux-maj,#depenses-copier,#journal-copier,#bagages-vider,[data-devise],[data-suppr-depense],[data-suppr-bagage],[data-journal-modifier],[data-journal-supprimer],[data-qui],[data-filtre-qui],[data-decision],[data-scenario-charger],[data-scenario-supprimer],[data-suppr-urgence],[data-pays-ouvrir],[data-devise-ouvrir],#scenario-enregistrer,#decisions-copier,[data-recaler],[data-fixer],[data-defixer],#hl-carte,#hl-meteo,#lien-proches');
      if (!c) return;
      if (c.hasAttribute('data-sync')) { actionSync(c.getAttribute('data-sync'), c); return; }
      if (c.hasAttribute('data-onglet-fiche')) { choisirOngletFiche(c.getAttribute('data-onglet-fiche')); return; }
      if (c.hasAttribute('data-rab-moins') || c.hasAttribute('data-rab-plus')) {
        var rplus = c.hasAttribute('data-rab-plus'), reid = c.getAttribute(rplus ? 'data-rab-plus' : 'data-rab-moins');
        var rv = Math.max(0, Math.min(60, rabEtape(reid) + (rplus ? 1 : -1)));
        if (rv) plan.marges[cleRab(reid)] = rv; else delete plan.marges[cleRab(reid)];
        sauverPlan(); rafraichir();
        refocus('[data-rab-' + (rplus ? 'plus' : 'moins') + '="' + reid + '"]');
        return;
      }
      if (c.hasAttribute('data-act-on') || c.hasAttribute('data-act-off')) {
        var on = c.hasAttribute('data-act-on'), aid = c.getAttribute(on ? 'data-act-on' : 'data-act-off'), ra = activiteParId(aid);
        choisirActivite(aid, on);
        if (on && ra) ouverts['act|' + aid] = false;
        rafraichir();
        if (ra) {
          var pl = placement(ra.e, ra.a, indexAct(ra.e, ra.a));
          toast(on ? 'Ajoutée' + (pl ? ' au J' + pl[0] : '') + (ra.a.jours >= 1 ? ' · +' + jours(ra.a.jours) + ', la suite est décalée' : '')
            : 'Retirée du programme' + (ra.a.jours >= 1 ? ' · −' + jours(ra.a.jours) : ''));
        }
        return;
      }
      if (c.hasAttribute('data-pg-haut') || c.hasAttribute('data-pg-bas')) {
        var haut = c.hasAttribute('data-pg-haut'), kc = c.getAttribute(haut ? 'data-pg-haut' : 'data-pg-bas'), rc = trouverActivite(kc);
        if (rc) { deplacerDansJour(rc.e, rc.a, haut ? -1 : 1); rafraichir(); refocus('[data-pg-' + (haut ? 'haut' : 'bas') + '="' + kc + '"]'); }
        return;
      }
      if (c.hasAttribute('data-act-sauver')) { sauverModifAct(c.getAttribute('data-act-sauver'), c); return; }
      if (c.hasAttribute('data-doc')) {
        if (c.getAttribute('data-doc') === 'retirer') { if (!confirm('Retirer le lien du document ?')) return; poserDoc(null); }
        else {
          var lien = ($('#doc-lien').value || '').trim();
          if (!/^https:\/\/\S+$/.test(lien)) { toast('Collez un lien qui commence par https://'); $('#doc-lien').focus(); return; }
          poserDoc(lien);
        }
        apresSauvegarde(); rendreLogistique(); toast(c.getAttribute('data-doc') === 'retirer' ? 'Lien retiré' : 'Document lié ✓'); return;
      }
      if (c.hasAttribute('data-act-retablir')) { var rid = c.getAttribute('data-act-retablir'); changerDuree(rid, function () { delete activitesEdit[rid]; ecrire(CLES4.act, activitesEdit); }); delete ouverts['modif|' + rid]; rafraichir(); toast('Texte d’origine rétabli'); return; }
      if (c.hasAttribute('data-creer-jour')) { creerDansJour(c.getAttribute('data-etape'), +c.getAttribute('data-creer-jour'), c); return; }
      if (c.hasAttribute('data-idee')) { ideeDansJour(c.getAttribute('data-idee'), +c.getAttribute('data-idee-jour')); return; }
      if (c.hasAttribute('data-jour-ajout')) {
        var ej = donnees.etapes.filter(function (y) { return y.id === c.getAttribute('data-jour-ajout'); })[0];
        if (ej) { ajouterJour(ej); rafraichir(); refocus('[data-jour-ajout]'); toast('Un jour libre de plus · la suite recule d’un jour'); }
        return;
      }
      if (c.hasAttribute('data-jour-suppr')) {
        var es = donnees.etapes.filter(function (y) { return y.id === c.getAttribute('data-etape'); })[0];
        if (es && supprimerJour(es, +c.getAttribute('data-jour-suppr'))) { rafraichir(); toast('Jour supprimé · la suite avance d’un jour'); }
        return;
      }
      if (c.hasAttribute('data-ap-suppr')) { supprimerActivite(c.getAttribute('data-ap-suppr')); return; }
      if (c.hasAttribute('data-ee-reset')) { delete etapesEdit[c.getAttribute('data-ee-reset')]; ecrire(CLES4.edit, etapesEdit); injecter(); rafraichir(); toast('Texte d\'origine rétabli'); return; }
      if (c.hasAttribute('data-recaler')) { recaler(c.getAttribute('data-recaler')); return; }
      if (c.hasAttribute('data-fixer')) {
        fixes[c.getAttribute('data-fixer')] = { date: c.getAttribute('data-date'), motif: '' };
        ecrire(CLES3.fixes, fixes); rafraichir(); toast('Date verrouillée 🔒'); return;
      }
      if (c.hasAttribute('data-defixer')) { delete fixes[c.getAttribute('data-defixer')]; ecrire(CLES3.fixes, fixes); rafraichir(); toast('Date déverrouillée'); return; }
      if (c.id === 'hl-carte') { prechargerCarte(function (t) { progresHL = t; if (vueCourante() === 'horsligne') { dessinerHL(); if (/prête|Pas de réseau|ne permet/.test(t)) verifierHL(); } }); return; }
      if (c.id === 'hl-meteo') {
        prochainesEtapes(3).forEach(function (x) { delete meteoEnCours[x.etape.id]; chargerMeteo(x.etape, function () { if (vueCourante() === 'horsligne') verifierHL(); }); });
        toast(navigator.onLine ? 'Chargement de la météo…' : 'Pas de réseau'); return;
      }
      if (c.id === 'lien-proches') {
        var lp = lienProches();
        if (navigator.share) navigator.share({ title: donnees.voyage.titre + ' : où sont-ils ?', url: lp }).catch(function () { /* partage annulé */ });
        else copier(lp, 'Lien de suivi copié');
        return;
      }
      if (c.hasAttribute('data-pays-ouvrir')) paysOuvert = c.getAttribute('data-pays-ouvrir');
      if (c.hasAttribute('data-devise-ouvrir') && DEVISES[c.getAttribute('data-devise-ouvrir')]) { taux.devise = c.getAttribute('data-devise-ouvrir'); ecrire(CLES.taux, taux); return; }
      if (c.hasAttribute('data-qui')) {
        // Attribution d'une tâche : personne → 1 → 2 → les deux → personne
        ev.preventDefault();
        var tid = c.getAttribute('data-qui'), val = qui.taches[tid];
        if (val == null) qui.taches[tid] = 0; else if (val < 2) qui.taches[tid] = val + 1; else delete qui.taches[tid];
        ecrire(CLES2.qui, qui); rafraichir(); refocus('[data-qui="' + tid + '"]');
        return;
      }
      if (c.hasAttribute('data-filtre-qui')) { filtreQui = c.getAttribute('data-filtre-qui'); rendreAFaire(); refocus('[data-filtre-qui="' + filtreQui + '"]'); return; }
      if (c.hasAttribute('data-decision')) {
        var pid2 = c.getAttribute('data-prop'), choix = c.getAttribute('data-decision');
        var prop = (donnees.propositions || []).filter(function (x) { return x.id === pid2; })[0];
        if (!prop) return;
        if (choix === 'a-decider') delete decisions[pid2]; else decisions[pid2] = choix;
        ecrire(CLES2.decisions, decisions);
        (prop.activites || []).forEach(function (aid) { if (choix === 'a-decider') delete plan.activites[aid]; else plan.activites[aid] = choix === 'acceptee'; });
        if ((prop.activites || []).length) sauverPlan();
        propsOuvertes[pid2] = true;
        rafraichir(); majPastille();
        toast(choix === 'acceptee' ? 'Retenue ✓' + ((prop.activites || []).length ? ' Dates et budget mis à jour' : '') : (choix === 'refusee' ? 'Pas retenue' : 'Remise à décider'));
        return;
      }
      if (c.id === 'decisions-copier') { copier(texteDecisions(), 'Décisions copiées'); return; }
      if (c.id === 'scenario-enregistrer') {
        var nomS = prompt('Nom du scénario (par exemple « Avec Sucre et Potosí »)');
        if (nomS && nomS.trim()) { scenarios.push({ id: Date.now(), nom: nomS.trim().slice(0, 30), plan: copiePlan(plan) }); ecrire(CLES2.scenarios, scenarios); rafraichir(); toast('Scénario enregistré'); }
        return;
      }
      if (c.hasAttribute('data-scenario-charger') || c.hasAttribute('data-scenario-supprimer')) {
        var charger = c.hasAttribute('data-scenario-charger'), sid = +c.getAttribute(charger ? 'data-scenario-charger' : 'data-scenario-supprimer');
        var sc = scenarios.filter(function (x) { return x.id === sid; })[0];
        if (!sc) return;
        if (charger) {
          if (confirm('Remplacer le plan actuel par « ' + sc.nom + ' » ? Enregistrez d\'abord le plan actuel comme scénario si vous voulez le garder.')) { plan = copiePlan(sc.plan); sauverPlan(); rafraichir(); toast('Scénario chargé'); }
        } else if (confirm('Supprimer le scénario « ' + sc.nom + ' » ?')) { scenarios = scenarios.filter(function (x) { return x.id !== sid; }); ecrire(CLES2.scenarios, scenarios); rafraichir(); }
        return;
      }
      if (c.hasAttribute('data-suppr-urgence')) {
        var uid = c.getAttribute('data-suppr-urgence');
        if (confirm('Retirer cette ligne ?')) { urgence = urgence.filter(function (u) { return u.id !== uid; }); ecrire(CLES2.urgence, urgence); rendreUrgence(); }
        return;
      }
      if (c.hasAttribute('data-plan-ouvrir')) sectionsOuvertes[c.getAttribute('data-plan-ouvrir')] = true;
      if (c.hasAttribute('data-aller-section')) {
        // Depuis la frise de l'accueil : ouvrir les étapes directement à la bonne section
        var sec = c.getAttribute('data-aller-section');
        setTimeout(function () { var t = document.getElementById('section-' + sec); if (t) t.scrollIntoView({ block: 'start' }); }, 60);
        return;
      }
      if (c.hasAttribute('data-section')) {
        var cible = document.getElementById('section-' + c.getAttribute('data-section'));
        if (cible) cible.scrollIntoView({ block: 'start' });
      }
      else if (c.hasAttribute('data-fiche')) { carte && carte.closePopup(); ouvrirFiche(c.getAttribute('data-fiche')); }
      else if (c.hasAttribute('data-fermer')) fermerFiche();
      else if (c.hasAttribute('data-carte')) {
        var id = c.getAttribute('data-carte');
        fermerFiche(); location.hash = '#carte';
        setTimeout(function () {
          var e = donnees.etapes.filter(function (x) { return x.id === id; })[0];
          if (!carte || !e) return;
          // Cadrer l'étape et ses points d'intérêt.
          var pts = [[e.lat, e.lng]].concat((e.activites || []).filter(function (a) { return typeof a.lat === 'number'; }).map(function (a) { return [a.lat, a.lng]; }));
          if (pts.length > 1) carte.fitBounds(pts, { padding: [50, 50], maxZoom: 12 }); else carte.setView([e.lat, e.lng], 11);
        }, 120);
      }
      else if (c.hasAttribute('data-parcours')) {
        var rp = trouverActivite(c.getAttribute('data-parcours'));
        fermerFiche(); location.hash = '#carte';
        setTimeout(function () {
          if (!carte || !rp) return;
          var pas = rp.a.parcours || (rp.e.parcours || []).filter(function (p) { return p.act === rp.a.id; });
          if (!pas.length) return;
          // de la place en haut pour les boutons et en bas pour la légende, sans dézoomer au point de cacher les tracés
          var zone = zoneParcours({ pas: pas });
          var z = Math.max(9, Math.min(13, carte.getBoundsZoom(zone, false, L.point(40, 260))));
          carte.setView(zone.getCenter(), z, { animate: false });
          carte.panBy([0, 25], { animate: false });
          majParcours();
          if (!rp.a.parcours) choisirJourParcours(pas[0].jour);
        }, 120);
      }
      else if (c.hasAttribute('data-moins') || c.hasAttribute('data-plus')) {
        var eid = c.getAttribute('data-moins') || c.getAttribute('data-plus');
        var et = donnees.etapes.filter(function (x) { return x.id === eid; })[0];
        var v = joursBase(et) + (c.hasAttribute('data-plus') ? 1 : -1);
        var vNouv = Math.max(0, Math.min(60, v));
        if (vNouv < joursBase(et)) { retirerUnJour(et, joursTotal(et), 0); ecrire(CLES4.prog, prog); }
        plan.jours[eid] = vNouv;
        sauverPlan(); rafraichir();
        refocus('[data-' + (c.hasAttribute('data-plus') ? 'plus' : 'moins') + '="' + eid + '"]');
      }
      else if (c.hasAttribute('data-marge-moins') || c.hasAttribute('data-marge-plus')) {
        var plus = c.hasAttribute('data-marge-plus');
        var pid = c.getAttribute(plus ? 'data-marge-plus' : 'data-marge-moins');
        plan.marges[pid] = Math.max(0, Math.min(60, margePays(pid) + (plus ? 1 : -1)));
        sauverPlan(); rafraichir();
        refocus('[data-marge-' + (plus ? 'plus' : 'moins') + '="' + pid + '"]');
      }
      else if (c.hasAttribute('data-copier')) copier(c.getAttribute('data-copier'));
      else if (c.hasAttribute('data-filtre')) { filtreResa = c.getAttribute('data-filtre'); rendreReservations(); }
      else if (c.id === 'plan-copier') copier(resumeTexte());
      else if (c.id === 'plan-reset') {
        if (confirm('Revenir aux durées et activités de départ ?')) { plan = { debut: null, jours: {}, activites: {}, marges: {} }; sauverPlan(); rafraichir(); toast('Valeurs de départ rétablies'); }
      }
      else if (c.hasAttribute('data-service')) {
        var service = c.getAttribute('data-service');
        servicesMasques[service] = !servicesMasques[service];
        c.setAttribute('aria-pressed', String(!servicesMasques[service]));
        if (coucheServices) dessinerServices();
      }
      else if (c.id === 'bouton-activites') {
        var on = c.getAttribute('aria-pressed') !== 'true';
        c.setAttribute('aria-pressed', String(on));
        if (carte) { if (on) coucheActivites.addTo(carte); else carte.removeLayer(coucheActivites); majParcours(); }
      }
      else if (c.id === 'bouton-ensemble') vueEnsemble();
      else if (c.id === 'bouton-position') localiser();
      else if (c.id === 'afaire-masquer') {
        masquerFaits = !masquerFaits;
        try { localStorage.setItem(CLE_MASQUER, masquerFaits ? '1' : '0'); } catch (e) { /* ignoré */ }
        rendreAFaire(); refocus('#afaire-masquer');
      }
      else if (c.id === 'agenda') {
        if (!donnees.voyage.datesProvisoires || confirm('Les dates sont encore provisoires : l\'agenda ne se mettra pas à jour tout seul si elles changent. Créer le fichier quand même ?')) exporterAgenda();
      }
      else if (c.id === 'sauvegarder') { sauvegarder(); if (vueCourante() === 'horsligne') verifierHL(); }
      else if (c.id === 'taux-maj') majTaux(true);
      else if (c.id === 'depenses-copier') copier(texteDepenses(), 'Dépenses copiées');
      else if (c.id === 'journal-copier') copier(texteJournal(), 'Journal copié');
      else if (c.id === 'bagages-vider') {
        if (confirm('Décocher tous les objets pour refaire le sac ?')) { bagages.coches = {}; ecrire(CLES.bagages, bagages); rendreBagages(); }
      }
      else if (c.hasAttribute('data-devise')) { taux.devise = c.getAttribute('data-devise'); ecrire(CLES.taux, taux); rendreDevises(); refocus('[data-devise="' + taux.devise + '"]'); }
      else if (c.hasAttribute('data-suppr-depense')) {
        if (confirm('Supprimer cette dépense ?')) {
          var did = +c.getAttribute('data-suppr-depense');
          depenses = depenses.filter(function (d) { return d.id !== did; });
          ecrire(CLES.depenses, depenses); rafraichir();
        }
      }
      else if (c.hasAttribute('data-suppr-bagage')) {
        ev.preventDefault();
        var bid = c.getAttribute('data-suppr-bagage');
        bagages.perso = bagages.perso.filter(function (b) { return b.id !== bid; });
        delete bagages.coches[bid];
        ecrire(CLES.bagages, bagages); rafraichir();
      }
      else if (c.hasAttribute('data-journal-modifier')) { dateJournal = c.getAttribute('data-journal-modifier'); rendreJournal(); window.scrollTo(0, 0); }
      else if (c.hasAttribute('data-journal-supprimer')) {
        var jd = c.getAttribute('data-journal-supprimer');
        if (confirm('Supprimer la page du ' + dCourt(versDate(jd)) + ' ?')) { delete journal[jd]; ecrire(CLES.journal, journal); rafraichir(); }
      }
      else if (c.id === 'partager') {
        var adresse = location.origin + location.pathname;
        if (navigator.share) navigator.share({ title: donnees.voyage.titre, url: adresse }).catch(function () { /* partage annulé */ });
        else copier(adresse, 'Lien copié');
      }
      else if (c.id === 'bouton-hors-ligne') prechargerCarte();
    });

    document.addEventListener('change', function (ev) {
      var t = ev.target;
      if (t.hasAttribute && t.hasAttribute('data-pg-jour')) {
        var kj = t.getAttribute('data-pg-jour'), rj = trouverActivite(kj);
        if (rj) { placerActivite(rj.e, rj.a, parseInt(t.value, 10) || 0); rafraichir(); refocus('[data-pg-jour="' + kj + '"]'); }
      }
      else if (t.hasAttribute && t.hasAttribute('data-ee')) { modifierEtape(t.getAttribute('data-ee-id'), t.getAttribute('data-ee'), t.value); }
      else if (t.id === 'plan-debut' && t.value) { plan.debut = t.value; sauverPlan(); rafraichir(); }
      else if (t.hasAttribute && t.hasAttribute('data-act')) {
        choisirActivite(t.getAttribute('data-act'), t.checked);
        rafraichir();
        refocus('[data-act="' + t.getAttribute('data-act') + '"]');
      }
      else if (t.id === 'journal-date' && t.value) { dateJournal = t.value; rendreJournal(); refocus('#journal-date'); }
      else if (t.id === 'restaurer' && t.files && t.files[0]) restaurer(t.files[0]);
      else if (t.id === 'taux-manuel') {
        var tm = nombre(t.value), code = taux.devise;
        if (tm && tm > 0) taux.manuel[code] = tm; else delete taux.manuel[code];
        ecrire(CLES.taux, taux); rendreDevises();
        toast(tm && tm > 0 ? 'Votre taux est utilisé' : 'Retour au taux automatique');
      }
      else if (t.hasAttribute && t.hasAttribute('data-bagage')) {
        var gid = t.getAttribute('data-bagage');
        if (t.checked) bagages.coches[gid] = true; else delete bagages.coches[gid];
        ecrire(CLES.bagages, bagages); rafraichir();
        refocus('[data-bagage="' + gid + '"]');
      }
      else if (t.hasAttribute && t.hasAttribute('data-heb') && t.type === 'radio') {
        majHeb(t.getAttribute('data-heb'), 'statut', t.value); rafraichir();
        refocus('[data-heb-champ="statut"][value="' + t.value + '"]');
      }
      else if (t.hasAttribute && t.hasAttribute('data-heb') && t.getAttribute('data-heb-champ') === 'lien') {
        if (t.value && !lienSur(t.value.trim())) toast('Le lien doit commencer par https://');
        rafraichir();
      }
      else if (t.hasAttribute && t.hasAttribute('data-fixe-date')) {
        var fx = fixes[t.getAttribute('data-fixe-date')];
        if (fx && t.value) { fx.date = t.value; ecrire(CLES3.fixes, fixes); rafraichir(); }
      }
      else if (t.id === 'budget-cible') {
        var bc = nombre(t.value);
        if (bc && bc > 0) ecrire(CLES3.cible, bc); else { try { localStorage.removeItem(CLES3.cible); } catch (err) { /* ignoré */ } apresSauvegarde(); }
        rendreDepenses();
      }
      else if (t.hasAttribute && t.hasAttribute('data-nom-qui')) { rendreAFaire(); }
      else if (t.hasAttribute && t.hasAttribute('data-urgence')) { rendreUrgence(); }
      else if (t.hasAttribute && t.hasAttribute('data-fait')) {
        var fid = t.getAttribute('data-fait');
        if (fid.indexOf('heb-') === 0) majHeb(fid.slice(4), 'statut', t.checked ? 'reserve' : 'a-chercher'); else faits[fid] = t.checked;
        sauverFaits(); rafraichir();
        refocus('[data-fait="' + fid + '"]');
        if (t.checked) toast('C\'est fait ✓');
      }
    });

    // Saisie en direct : convertisseur (les deux champs se répondent) et notes d'étape
    document.addEventListener('input', function (ev) {
      var t = ev.target;
      if (t.id === 'conv-local' || t.id === 'conv-eur') {
        var v = nombre(t.value), tx = tauxDe(taux.devise), autre = $(t.id === 'conv-local' ? '#conv-eur' : '#conv-local');
        autre.value = v == null ? '' : fmtNombre.format(t.id === 'conv-local' ? v / tx : v * tx);
      }
      else if (t.hasAttribute && t.hasAttribute('data-heb') && t.type !== 'radio') majHeb(t.getAttribute('data-heb'), t.getAttribute('data-heb-champ'), t.value.trim());
      else if (t.hasAttribute && t.hasAttribute('data-fixe-motif')) {
        var fm = fixes[t.getAttribute('data-fixe-motif')];
        if (fm) { fm.motif = t.value.trim(); ecrire(CLES3.fixes, fixes); }
      }
      else if (t.hasAttribute && t.hasAttribute('data-nom-qui')) { qui.noms[+t.getAttribute('data-nom-qui')] = t.value.trim(); ecrire(CLES2.qui, qui); }
      else if (t.hasAttribute && t.hasAttribute('data-urgence')) {
        var ul = urgence.filter(function (u) { return u.id === t.getAttribute('data-urgence'); })[0];
        if (ul) { ul.valeur = t.value; ecrire(CLES2.urgence, urgence); }
      }
      else if (t.hasAttribute && t.hasAttribute('data-note')) {
        var nid = t.getAttribute('data-note');
        if (t.value.trim()) notesPerso[nid] = t.value; else delete notesPerso[nid];
        ecrire(CLES.notes, notesPerso);
      }
    });
    document.addEventListener('submit', function (ev) {
      var f = ev.target;
      if (f.id === 'form-depense') { ev.preventDefault(); ajouterDepense(f); }
      else if (f.id === 'form-bagage') {
        ev.preventDefault();
        var nom = f.nom.value.trim();
        if (!nom) { f.nom.focus(); return; }
        bagages.perso.push({ id: 'perso-' + Date.now(), nom: nom, cat: f.cat.value });
        bagagesOuverts[f.cat.value] = true;
        ecrire(CLES.bagages, bagages); rendreBagages(); toast('Ajouté à la liste');
      }
      else if (f.id === 'form-urgence') {
        ev.preventDefault();
        var lib = f.libelle.value.trim();
        if (!lib) { f.libelle.focus(); return; }
        urgence.push({ id: 'u' + Date.now(), libelle: lib, valeur: '' });
        ecrire(CLES2.urgence, urgence); rendreUrgence(); refocus('[data-urgence="' + urgence[urgence.length - 1].id + '"]');
      }
      else if (f.id === 'form-journal') {
        ev.preventDefault();
        var jd = f.date.value || isoAuj(), txt = f.texte.value.trim(), hum = f.humeur.value;
        if (!txt && !hum) { toast('Écrivez quelques mots ou choisissez une humeur'); return; }
        journal[jd] = { humeur: hum || null, texte: txt };
        ecrire(CLES.journal, journal); dateJournal = null; rendreJournal(); toast('Page enregistrée ✓');
      }
    });

    // Recherche dans les étapes
    $('#bouton-recherche').addEventListener('click', function () { basculerRecherche(); });
    $('#recherche-etapes').addEventListener('input', filtrerEtapes);
    $('#recherche-conseils').addEventListener('input', filtrerConseils);
    $('#recherche-etapes').addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') basculerRecherche(false);
      if (ev.key === 'Enter') ev.target.blur();
    });

    // Mémoriser les sections dépliées pour les garder ouvertes après un recalcul
    document.addEventListener('toggle', function (ev) {
      var el = ev.target;
      if (!el.getAttribute) return;
      if (el.id === 'meteo-fiche') {
        meteoOuverte = el.open;
        var em = ficheOuverte && donnees.etapes.filter(function (y) { return y.id === ficheOuverte; })[0];
        if (el.open && em) { majMeteoFiche(); chargerMeteo(em, majMeteoFiche); setTimeout(majMeteoFiche, 6000); }
        return;
      }
      var s = el.getAttribute('data-plan-section'), a = el.getAttribute('data-afaire-cat'), g = el.getAttribute('data-bagages-cat');
      if (g) bagagesOuverts[g] = el.open;
      if (el.getAttribute('data-prop-id')) propsOuvertes[el.getAttribute('data-prop-id')] = el.open;
      if (s) sectionsOuvertes[s] = el.open;
      if (a) afaireOuvertes[a] = el.open;
    }, true);

    var d = $('#fiche');
    brancherGlisser();
    d.addEventListener('click', function (ev) { if (ev.target === d) fermerFiche(); });
    // Onglets de la fiche au clavier : flèches gauche / droite
    d.addEventListener('keydown', function (ev) {
      var t = ev.target;
      if (!t.hasAttribute || !t.hasAttribute('data-onglet-fiche') || (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft')) return;
      var l = Array.prototype.slice.call(d.querySelectorAll('[data-onglet-fiche]')), i = l.indexOf(t);
      var n = l[(i + (ev.key === 'ArrowRight' ? 1 : l.length - 1)) % l.length];
      ev.preventDefault();
      choisirOngletFiche(n.getAttribute('data-onglet-fiche'), true);
    });
    // À la fermeture (bouton, touche Échap, geste retour) : la liste des étapes affiche la note qu'on vient d'écrire
    d.addEventListener('close', function () {
      ficheOuverte = null;
      if (vueCourante() === 'etapes') { var yy = window.scrollY; rendreEtapes(); window.scrollTo(0, yy); }
    });

    window.addEventListener('hashchange', afficherVue);
    function reseau() { $('#hors-ligne').hidden = navigator.onLine; }
    window.addEventListener('online', reseau);
    window.addEventListener('offline', reseau);
    reseau();
  }

  /* ---------- Programme jour par jour, activités ajoutées, étapes modifiées ----------
     La durée d'une étape est un nombre de jours fixe (J1, J2, J3…). Chaque activité se place dans un jour
     et s'ordonne dans la journée. Tout se synchronise entre les téléphones. */
  var CLES4 = { prog: 'voyage-programme-v1', perso: 'voyage-activites-ajoutees-v1', edit: 'voyage-etapes-modifiees-v1', act: 'voyage-activites-modifiees-v1' };
  var prog = lire(CLES4.prog, {});             // « étape|activité » -> [jour, ordre] ; jour 0 = volontairement non placée
  var activitesPerso = lire(CLES4.perso, []);  // activités ajoutées dans l'appli : { id, etape, nom, jours, cout, statut }
  var etapesEdit = lire(CLES4.edit, {});       // étape -> { nom, notes } modifiés dans l'appli
  var activitesEdit = lire(CLES4.act, {});     // activité du voyage -> { nom, description } modifiés dans l'appli

  // Applique les activités ajoutées et les textes modifiés sur les données du voyage
  function injecter() {
    if (!donnees) return;
    donnees.etapes.forEach(function (e) {
      if (!e._orig) e._orig = { nom: e.nom, notes: e.notes, activites: e.activites || [] };
      var ed = etapesEdit[e.id] || {};
      e.nom = ed.nom || e._orig.nom;
      e.notes = typeof ed.notes === 'string' ? ed.notes : e._orig.notes;
      e.activites = e._orig.activites.map(function (a) {
        var m = activitesEdit[a.id];
        if (!m) return a;
        var c = Object.assign({}, a, m); c.modifiee = true;
        return c;
      }).concat(activitesPerso.filter(function (p) { return p.etape === e.id; }).map(function (p) {
        return { id: p.id, nom: p.nom, jours: p.jours || 0, cout: p.cout || null, statut: p.statut || 'prevu', description: p.description || '', lat: p.lat, lng: p.lng, perso: true };
      }));
    });
  }

  function clePg(e, a) { return e.id + '|' + a.id; }
  // Place d'une activité : [jour, ordre] ou null si elle n'est pas placée
  function placement(e, a, idx) {
    var p = prog[clePg(e, a)];
    if (p) return p[0] > 0 ? p : null;
    if (a.jour) return [a.jour, 100 + idx];
    return null;
  }
  /* Une activité de plusieurs jours (trek…) est rangée à son premier jour et couvre les suivants. */
  function duree(a) { return Math.max(1, a.jours || 0); }
  // couvert[n] : le jour n+1 est occupé par une activité retenue (le jour même ou commencée avant)
  function couverture(jr) {
    var c = jr.map(function () { return false; });
    jr.forEach(function (l, n) {
      l.filter(activiteChoisie).forEach(function (a) { for (var k = 0; k < duree(a) && n + k < c.length; k++) c[n + k] = true; });
    });
    return c;
  }
  // Blocs affichés : un jour seul, ou les jours qu'une activité longue réunit
  function blocsDe(jr) {
    var blocs = [], n = 0, m, fin;
    while (n < jr.length) {
      fin = n;
      for (m = n; m <= fin && m < jr.length; m++) jr[m].filter(activiteChoisie).forEach(function (a) { fin = Math.max(fin, m + duree(a) - 1); });
      fin = Math.min(fin, jr.length - 1);
      blocs.push({ debut: n + 1, nb: fin - n + 1 });
      n = fin + 1;
    }
    return blocs;
  }
  function blocDuJour(P, N) { return P.blocs.filter(function (b) { return N >= b.debut && N < b.debut + b.nb; })[0]; }
  // Jours de l'étape (tableaux d'activités dans l'ordre) + activités pas encore placées
  function programme(e, D) {
    var jr = [], libres = [], i;
    for (i = 0; i < D; i++) jr.push([]);
    (e.activites || []).forEach(function (a, idx) {
      var p = placement(e, a, idx);
      if (p && p[0] >= 1 && p[0] <= D) jr[p[0] - 1].push({ a: a, o: p[1], idx: idx }); else libres.push(a);
    });
    jr = jr.map(function (l) { return l.sort(function (x, y) { return x.o - y.o || x.idx - y.idx; }).map(function (z) { return z.a; }); });
    // Une activité retenue d'un jour ou plus, jamais placée à la main, occupe d'office des jours libres (de préférence après J1, jour d'arrivée). Les plus longues d'abord.
    var auto = libres.filter(function (a) { return (a.jours || 0) >= 1 && activiteChoisie(a) && !prog[clePg(e, a)]; })
      .sort(function (a, b) { return b.jours - a.jours; });
    auto.forEach(function (a) {
      var c = couverture(jr), suite = [], seuls = [], n, k;
      for (n = 0; n < D; n++) {
        if (c[n]) continue;
        seuls.push(n);
        for (k = 1; k < a.jours && n + k < D && !c[n + k]; k++);
        if (k === a.jours) suite.push(n);
      }
      var choix = suite.length ? suite : seuls;
      n = choix.filter(function (x) { return x > 0; })[0];
      if (n === undefined) n = choix[0];
      if (n === undefined) return;
      jr[n].push(a);
      libres.splice(libres.indexOf(a), 1);
    });
    return { jours: jr, libres: libres, couvert: couverture(jr), blocs: blocsDe(jr) };
  }
  function renumeroter(e, jour, liste) {
    liste.forEach(function (a, n) { prog[clePg(e, a)] = [jour, n + 1]; });
  }
  function trouverActivite(cle) {
    var i = cle.indexOf('|'), e = donnees.etapes.filter(function (y) { return y.id === cle.slice(0, i); })[0];
    var a = e && (e.activites || []).filter(function (y) { return y.id === cle.slice(i + 1); })[0];
    return a ? { e: e, a: a } : null;
  }
  /* Volets ouverts dans la fiche (activités, jours) : ils restent ouverts quand l'écran se redessine */
  var ouverts = {};
  document.addEventListener('toggle', function (ev) {
    var k = ev.target && ev.target.getAttribute && ev.target.getAttribute('data-ouvert');
    if (k) { if (ev.target.open) ouverts[k] = true; else delete ouverts[k]; }
  }, true);

  /* Durée d'une étape = jours de base + jours des activités cochées */
  function joursTotal(e) {
    return joursBase(e) + (e.activites || []).filter(activiteChoisie).reduce(function (s, a) { return s + (a.jours || 0); }, 0);
  }
  function indexAct(e, a) { return (e.activites || []).indexOf(a); }
  function activiteParId(id) {
    for (var i = 0; i < donnees.etapes.length; i++) {
      var e = donnees.etapes[i], a = (e.activites || []).filter(function (y) { return y.id === id; })[0];
      if (a) return { e: e, a: a };
    }
    return null;
  }
  // Décale les jours du programme à partir du jour « depuis » (delta = +1 : un jour s'insère, −1 : un jour disparaît)
  function decalerJours(e, depuis, delta) {
    (e.activites || []).forEach(function (a, idx) {
      var p = placement(e, a, idx);
      if (p && p[0] >= depuis) prog[clePg(e, a)] = [p[0] + delta, p[1]];
    });
  }
  // Fige les places calculées d'office : avant une modification, chaque activité garde le jour où on la voit
  function figer(e) {
    programme(e, joursTotal(e)).jours.forEach(function (l, n) { renumeroter(e, n + 1, l); });
  }
  // Un jour de moins : on supprime un jour vide (celui voulu, sinon le dernier jour vide) et la suite remonte
  function retirerUnJour(e, Dancien, prefere) {
    var P = programme(e, Dancien), cible = 0, i;
    if (prefere >= 1 && prefere <= Dancien && !P.couvert[prefere - 1]) cible = prefere;
    else for (i = Dancien; i >= 1; i--) if (!P.couvert[i - 1]) { cible = i; break; }
    if (!cible) return;
    P.jours[cible - 1].forEach(function (a) { prog[clePg(e, a)] = [0, 0]; });
    decalerJours(e, cible + 1, -1);
  }
  // Une activité qu'on retire ou supprime : elle quitte son jour, et ce jour disparaît s'il se vide
  function deretenir(e, a) {
    if ((a.jours || 0) < 1 || !activiteChoisie(a)) return;
    figer(e);
    var Dold = joursTotal(e), p = placement(e, a, indexAct(e, a)), n;
    prog[clePg(e, a)] = [0, 0];
    for (n = 0; n < a.jours; n++) retirerUnJour(e, Dold - n, p ? p[0] : 0);
  }
  // Une activité qu'on ajoute sans préciser le jour va à la fin : dans le jour que son ajout vient de créer
  function placerFin(e, a) {
    var D = joursTotal(e), jour = D, P;
    if (D < 1) return;
    if (!(a.jours >= 1) && a.avec) {
      var pa = (e.activites || []).filter(function (b) { return b.id === a.avec; })[0], pp = pa && placement(e, pa, indexAct(e, pa));
      if (pp && pp[0] <= D) jour = pp[0];
    }
    else if (a.jours > 1) jour = Math.max(1, D - a.jours + 1);
    P = programme(e, D);
    P.jours[jour - 1].push(a);
    renumeroter(e, jour, P.jours[jour - 1]);
  }
  function choisirActivite(id, choisie) {
    var r = activiteParId(id);
    if (!r) { plan.activites[id] = choisie; sauverPlan(); return; }
    var e = r.e, a = r.a, avant = activiteChoisie(a);
    if (choisie && !avant) {
      figer(e);
      plan.activites[id] = true;
      if (!placement(e, a, indexAct(e, a))) placerFin(e, a);
    } else if (!choisie && avant) {
      deretenir(e, a);
      plan.activites[id] = false;
    } else plan.activites[id] = choisie;
    ecrire(CLES4.prog, prog);
    sauverPlan();
  }
  /* Met une activité (pas encore au programme) dans le jour N.
     Activité d'un jour ou plus : si le jour N est libre, elle commence là ; sinon ses jours s'insèrent juste après et la suite recule. */
  function mettreDansJour(e, a, N) {
    var j = a.jours || 0, cible = N, P, l;
    figer(e);
    prog[clePg(e, a)] = [0, 0];
    if (j >= 1) {
      P = programme(e, joursTotal(e));
      if (!P.couvert[N - 1] && joursBase(e) >= 1) {
        plan.jours[e.id] = joursBase(e) - 1;
        if (j > 1) decalerJours(e, N + 1, j - 1);
      } else {
        var b = blocDuJour(P, N), fin = b ? b.debut + b.nb - 1 : N;
        decalerJours(e, fin + 1, j); cible = fin + 1;
      }
    }
    plan.activites[a.id] = true;
    l = programme(e, joursTotal(e)).jours[cible - 1].filter(function (b) { return b !== a; });
    l.push(a); renumeroter(e, cible, l);
    ecrire(CLES4.prog, prog); sauverPlan();
    return cible;
  }
  // Réécrit le programme d'après des blocs de jours mis dans un nouvel ordre
  function rangerBlocs(e, P, blocs) {
    var debut = 1;
    blocs.forEach(function (b) {
      for (var k = 0; k < b.nb; k++) renumeroter(e, debut + k, P.jours[b.debut - 1 + k]);
      debut += b.nb;
    });
  }
  function placerActivite(e, a, jour) {
    figer(e);
    var Dold = joursTotal(e), avant = activiteChoisie(a), P = programme(e, Dold), l2, b;
    // Activité de plusieurs jours déjà au programme : ses jours se déplacent ensemble
    if (avant && a.jours > 1 && jour > 0) {
      var de = P.blocs.filter(function (x) { return P.jours.slice(x.debut - 1, x.debut - 1 + x.nb).some(function (l) { return l.indexOf(a) >= 0; }); })[0];
      var vers = blocDuJour(P, jour);
      if (de && vers) {
        if (de !== vers) {
          var blocs = P.blocs.slice();
          blocs.splice(blocs.indexOf(de), 1);
          blocs.splice(blocs.indexOf(vers) + (vers.debut > de.debut ? 1 : 0), 0, de);
          rangerBlocs(e, P, blocs);
          ecrire(CLES4.prog, prog);
        }
        return;
      }
    }
    P.jours.forEach(function (l, n) {
      var k = l.indexOf(a);
      if (k >= 0) { l.splice(k, 1); renumeroter(e, n + 1, l); }
    });
    prog[clePg(e, a)] = [0, 0];
    if (jour > 0 && jour <= Dold) {
      if (!avant) {
        plan.activites[a.id] = true;
        if ((a.jours || 0) >= 1) { // l'activité s'insère : les jours suivants reculent
          b = blocDuJour(P, jour);
          if (b) jour = b.debut;
          decalerJours(e, jour, a.jours);
        }
      }
      l2 = programme(e, joursTotal(e)).jours[jour - 1];
      l2.push(a); renumeroter(e, jour, l2);
      if (!avant) sauverPlan();
    }
    ecrire(CLES4.prog, prog);
  }
  /* Change la durée d'une activité (« modifier » enregistre la nouvelle valeur) et ajuste le programme autour. */
  function changerDuree(id, modifier) {
    var r = activiteParId(id);
    if (!r || !activiteChoisie(r.a)) { modifier(); injecter(); return; }
    var e = r.e, avant = r.a.jours || 0;
    figer(e);
    var Dold = joursTotal(e), p = placement(e, r.a, indexAct(e, r.a)), k;
    modifier(); injecter();
    var apres = (activiteParId(id).a.jours) || 0;
    if (p && apres > avant) decalerJours(e, p[0] + Math.max(1, avant), apres - Math.max(1, avant));
    for (k = 0; k < avant - apres; k++) retirerUnJour(e, Dold - k, p ? p[0] + Math.max(1, apres) : 0);
    ecrire(CLES4.prog, prog); sauverPlan();
  }
  function deplacerDansJour(e, a, sens) {
    figer(e);
    var P = programme(e, joursTotal(e));
    P.jours.forEach(function (l, n) {
      var k = l.indexOf(a), k2 = k + sens;
      if (k < 0 || k2 < 0 || k2 >= l.length) return;
      l[k] = l[k2]; l[k2] = a;
      renumeroter(e, n + 1, l);
    });
    ecrire(CLES4.prog, prog);
  }
  // Un jour libre en plus, à la fin
  function ajouterJour(e) {
    figer(e);
    plan.jours[e.id] = Math.min(60, joursBase(e) + 1);
    ecrire(CLES4.prog, prog); sauverPlan();
  }
  // Supprimer le jour N (seulement s'il est libre)
  function supprimerJour(e, N) {
    figer(e);
    var D = joursTotal(e), P = programme(e, D);
    if (P.couvert[N - 1]) { toast('Ce jour a des activités : retirez-les ou déplacez-les d\'abord'); return false; }
    if (joursBase(e) < 1) { toast('Ce jour vient d\'une activité d\'un jour : retirez l\'activité pour le supprimer'); return false; }
    retirerUnJour(e, D, N);
    plan.jours[e.id] = joursBase(e) - 1;
    ecrire(CLES4.prog, prog); sauverPlan();
    return true;
  }
  /* Nouvel ordre du programme lu à l'écran après un glisser-déposer :
     ordre = [{ ancien: n° du jour avant, acts: [ids dans l'ordre] }, …], aPlacer = ids sans jour */
  function appliquerOrdre(e, ordre, aPlacer) {
    var P = programme(e, joursTotal(e)), debut = 1;
    ordre.forEach(function (o) {
      var b = blocDuJour(P, o.ancien) || { debut: o.ancien, nb: 1 }, rangs = {}, places = {}, k;
      // chaque activité garde son décalage dans le bloc ; une activité venue d'ailleurs prend son premier jour
      for (k = 0; k < b.nb; k++) (P.jours[b.debut - 1 + k] || []).forEach(function (a) { places[a.id] = k; });
      o.acts.forEach(function (id) { var d = debut + (places[id] || 0); rangs[d] = (rangs[d] || 0) + 1; prog[e.id + '|' + id] = [d, rangs[d]]; });
      // les activités pas retenues mais rangées dans ces jours suivent
      for (k = 0; k < b.nb; k++) (P.jours[b.debut - 1 + k] || []).forEach(function (a) { if (!activiteChoisie(a)) prog[clePg(e, a)] = [debut + k, 100 + a.id.length]; });
      debut += b.nb;
    });
    aPlacer.forEach(function (id) { prog[e.id + '|' + id] = [0, 0]; });
    ecrire(CLES4.prog, prog);
  }

  var ICO_POIGNEE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M5 12h14M5 17h14" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" fill="none"/></svg>';
  var ICO_POUBELLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>';

  /* Petit compteur − n + (onglet Dates) */
  function compteurLigne(titre, sous, attr, id, valeur, aria) {
    return '<div class="duree-ligne"><span class="duree-texte"><b>' + titre + '</b>' + (sous ? '<span class="petit doux">' + sous + '</span>' : '') + '</span>' +
      '<span class="compteur"><button type="button" data-' + (attr ? attr + '-' : '') + 'moins="' + esc(id) + '" aria-label="' + esc(aria) + ' : un de moins">−</button>' +
      '<output aria-live="polite">' + valeur + '</output>' +
      '<button type="button" data-' + (attr ? attr + '-' : '') + 'plus="' + esc(id) + '" aria-label="' + esc(aria) + ' : un de plus">+</button></span></div>';
  }
  function compteurRab(e, titre) {
    return compteurLigne(esc(titre), '', 'rab', e.id, rabEtape(e.id), 'Jours de rab après ' + e.nom);
  }
  // Pastilles d'une activité : durée et prix
  function metaAct(e, a) {
    var av = a.avec && (e.activites || []).filter(function (b) { return b.id === a.avec; })[0];
    return (a.jours ? '<span class="chip chip-jour">' + jours(a.jours) + '</span>' : '<span class="chip">' + (av ? 'avec « ' + esc(av.nom) + ' »' : 'dans la journée') + '</span>') +
      (a.cout ? '<span class="chip chip-prix">' + fourchette(a.cout) + '</span>' : '');
  }

  /* Parcours détaillé d'une activité (trek) : ses étapes jour par jour, tracées sur la carte */
  var TRACES = { marche: { color: '#e8590c', weight: 4 }, voiture: { weight: 4, dashArray: '9 6' }, bateau: { color: '#1c7ed6', weight: 4, dashArray: '2 8' } };
  var COULEURS_VOITURE = ['#7b2cbf', '#c2185b', '#00796b', '#5d4037', '#827717']; // une couleur de voiture par jour
  var ICONES_MODE = { marche: '🥾', voiture: '🚗', bateau: '⛵' };
  function couleurVoiture(jour) { return COULEURS_VOITURE[(jour - 1) % COULEURS_VOITURE.length]; }
  var parcoursCarte = [], jourParcours = 0, legendeParcours = null; // jourParcours 0 = tous les jours
  var COULEURS_JOUR = ['#e8590c', '#7b2cbf', '#c2185b', '#00796b', '#5d4037', '#827717'];
  var secteur = null; // le parcours affiché sur la carte : celui qu'on regarde
  // Sous une activité d'une étape à tracés : durée, distance, dénivelé et lien vers la carte
  function htmlTraceActivite(e, a) {
    var pas = (e.parcours || []).filter(function (p) { return p.act === a.id; });
    if (!pas.length) return '';
    return pas.map(function (p) {
      return p.traces.map(function (t) { return t.infos ? '<p class="petit">' + ICONES_MODE[t.mode] + ' ' + esc(t.infos) + '</p>' : ''; }).join('') +
        '<p class="petit doux">' + esc(p.texte) + '</p>';
    }).join('') + '<button type="button" class="bouton" data-parcours="' + esc(e.id + '|' + a.id) + '">🗺️ Voir le tracé sur la carte</button>';
  }
  function htmlParcours(e, a) {
    if (!a.parcours) return htmlTraceActivite(e, a);
    var ko = 'parc|' + a.id, jour = 0, h = '';
    a.parcours.forEach(function (p, i) {
      if (p.jour !== jour) { jour = p.jour; h += '<p class="mini-titre">Jour ' + jour + ' du trek</p>'; }
      h += '<div class="parc-etape"><span class="point-parcours">' + (i + 1) + '</span><div><b>' + esc(p.titre) + '</b><br>' + esc(p.texte) + '</div></div>';
    });
    return '<details class="parcours" data-ouvert="' + esc(ko) + '"' + (ouverts[ko] ? ' open' : '') + '><summary>🥾 Parcours en ' + a.parcours.length + ' étapes</summary>' + h +
      (a.gratuits ? '<p class="mini-titre">🚐 Si on est en van : nuits gratuites</p><p class="petit">Réservées aux vans et camping-cars. Tente interdite hors des campings.</p>' +
        a.gratuits.map(function (c) { return '<p class="petit"><b>' + esc(c.nom) + '</b> : ' + esc(c.texte) + '</p>'; }).join('') : '') +
      '<p class="petit doux">Sur la carte : 🥾 orange = à pied, 🚗 tirets = voiture (une couleur par jour), ⛵ bleu pointillé = catamaran. Tracé indicatif (OpenStreetMap).</p></details>' +
      '<button type="button" class="bouton" data-parcours="' + esc(e.id + '|' + a.id) + '">🗺️ Voir le tracé sur la carte</button>';
  }
  // Point et direction (en degrés, depuis le nord) à une fraction de la longueur d'un tracé
  function surTrace(pts, part) {
    var xy = pts.map(function (p) { return [p[1] * Math.cos(p[0] * Math.PI / 180), p[0]]; });
    var longs = xy.slice(1).map(function (q, i) { return Math.hypot(q[0] - xy[i][0], q[1] - xy[i][1]); });
    var reste = part * longs.reduce(function (s, v) { return s + v; }, 0), i = 0;
    while (i < longs.length - 1 && reste > longs[i]) reste -= longs[i++];
    var f = longs[i] ? Math.min(1, reste / longs[i]) : 0;
    // direction lissée : entre deux points un peu avant et un peu après
    var a = xy[Math.max(0, i - 3)], b = xy[Math.min(xy.length - 1, i + 4)];
    return { point: [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f],
      angle: Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI };
  }
  function longueurKm(pts) {
    return pts.slice(1).reduce(function (s, p, i) { return s + Math.hypot((p[0] - pts[i][0]) * 111, (p[1] - pts[i][1]) * 111 * Math.cos(p[0] * Math.PI / 180)); }, 0);
  }
  function pictoTrace(point, html, taille, bulle, z) {
    L.marker(point, { keyboard: false, zIndexOffset: z, icon: L.divIcon({ className: '', html: html, iconSize: [taille, taille], iconAnchor: [taille / 2, taille / 2] }) })
      .bindPopup(bulle).addTo(coucheParcours);
  }
  function dessinerParcours() {
    coucheParcours.clearLayers();
    var lignes = [], vus = secteur ? [secteur] : [];
    vus.forEach(function (x) {
      x.pas.forEach(function (p, i) {
        if (jourParcours && p.jour !== jourParcours) return;
        var infos = p.traces.map(function (t) { return t.infos ? '<br>' + ICONES_MODE[t.mode] + ' ' + esc(t.infos) : ''; }).join('');
        var bulle = '<b>' + (i + 1) + '. ' + esc(p.titre) + '</b><br><span>' + esc(x.nom) + ' · jour ' + p.jour + '</span>' + infos + '<br><button class="bouton" data-fiche="' + esc(x.e.id) + '">Voir l\'étape</button>';
        p.traces.forEach(function (t) { lignes.push({ t: t, jour: p.jour, bulle: bulle, parJour: x.parJour }); });
        var fond = x.parJour ? ' style="background:' + couleurJour(p.jour) + '"' : '';
        pictoTrace(p.point, '<span class="point-parcours"' + fond + ' title="' + (i + 1) + '. ' + esc(p.titre) + '">' + (i + 1) + '</span>', 22, bulle, 2000);
      });
    });
    vus.forEach(function (x) {
      ((x.a || {}).gratuits || []).forEach(function (c) {
        pictoTrace(c.point, '<span class="picto-trace picto-libre" title="' + esc(c.nom) + '">🚐</span>', 28, '<b>' + esc(c.nom) + '</b><br><span>Si on est en van, gratuit. ' + esc(c.texte) + '</span>', 1400);
      });
    });
    vus.forEach(function (x) {
      if (jourParcours === 4) return; // le jour 4 on dort au refuge
      ((x.a || {}).camps || []).forEach(function (c) {
        pictoTrace(c.point, '<span class="picto-trace picto-camp" title="' + esc(c.nom) + '">⛺</span>', 28, '<b>' + esc(c.nom) + '</b><br><span>' + esc(c.texte) + '</span>', 1500);
      });
    });
    // les routes d'abord, pour que les sentiers et le bateau restent visibles par-dessus
    lignes.sort(function (x, y) { return (x.t.mode === 'voiture' ? 0 : 1) - (y.t.mode === 'voiture' ? 0 : 1); });
    lignes.forEach(function (x) {
      var mode = x.t.mode, style = Object.assign({}, TRACES[mode]), km = longueurKm(x.t.pts);
      if (x.parJour) style.color = couleurJour(x.jour);
      else if (mode === 'voiture') style.color = couleurVoiture(x.jour);
      L.polyline(x.t.pts, { color: '#fff', weight: style.weight + 3, opacity: .85, interactive: false }).addTo(coucheParcours);
      L.polyline(x.t.pts, style).bindPopup(x.bulle).addTo(coucheParcours);
      if (km > 2.5) (km > 25 ? [.2, .45, .8] : [.3, .75]).forEach(function (part) {
        var s = surTrace(x.t.pts, part);
        pictoTrace(s.point, '<span class="fleche-trace" style="color:' + style.color + ';transform:rotate(' + Math.round(s.angle) + 'deg)">▲</span>', 18, x.bulle, 500);
      });
      var m = surTrace(x.t.pts, km > 25 ? .63 : .52);
      pictoTrace(m.point, '<span class="picto-trace" style="border-color:' + style.color + '">' + ICONES_MODE[mode] + (mode === 'voiture' || x.parJour ? '<small style="color:' + style.color + '">J' + x.jour + '</small>' : '') + '</span>' +
        (x.parJour && x.t.infos ? '<span class="etiq-trace" style="border-color:' + style.color + '">' + esc(x.t.infos) + '</span>' : ''), 28, x.bulle, 1000);
    });
  }
  function couleurJour(jour) { return COULEURS_JOUR[(jour - 1) % COULEURS_JOUR.length]; }
  // Légende du secteur affiché, avec le choix du jour
  function creerLegendeParcours() {
    var c = L.control({ position: 'bottomright' });
    c.onAdd = function () {
      var x = secteur, d = L.DomUtil.create('div', 'legende legende-trek'), jrs = [], html;
      x.pas.forEach(function (p) { if (jrs.indexOf(p.jour) < 0) jrs.push(p.jour); });
      jrs.sort(function (a, b) { return a - b; });
      function trait(couleur, forme) { return '<i class="trait" style="border-top:4px ' + forme + ' ' + couleur + '"></i>'; }
      function aMode(mode, jour) { return x.pas.some(function (p) { return (!jour || p.jour === jour) && p.traces.some(function (t) { return t.mode === mode; }); }); }
      html = '<b>' + esc(x.parJour ? x.nom : 'Trek') + ' : quel jour ?</b><div class="jours-trek">' + [0].concat(jrs).map(function (j) {
        return '<button type="button" data-jour-trek="' + j + '" aria-pressed="' + (j === jourParcours) + '">' + (j ? 'J' + j : 'Tous') + '</button>';
      }).join('') + '</div>';
      if (x.parJour) {
        html += '<div class="cles-jours">' + jrs.map(function (j) {
          var p = x.pas.filter(function (q) { return q.jour === j; })[0];
          return '<span>' + trait(couleurJour(j), 'solid') + 'J' + j + ' ' + esc(p.court || p.titre) + '</span>';
        }).join('') + '</div><div class="cles-trek">' + (aMode('marche') ? '<span>🥾 plein</span>' : '') + (aMode('voiture') ? '<span>🚗 tirets</span>' : '') + (aMode('bateau') ? '<span>⛵ points</span>' : '') + '</div>';
      } else {
        html += '<div class="cles-trek"><span>🥾 ' + trait(TRACES.marche.color, 'solid') + 'À pied</span><span>⛵ ' + trait(TRACES.bateau.color, 'dotted') + 'Catamaran</span><span>⛺ Camping</span><span>🚐 Gratuit (van)</span>' +
          jrs.filter(function (j) { return aMode('voiture', j); }).map(function (j) { return '<span>🚗 ' + trait(couleurVoiture(j), 'dashed') + 'J' + j + '</span>'; }).join('') + '</div>';
      }
      d.innerHTML = html + '<span class="sens">▲ sens de l\'aller</span>';
      L.DomEvent.disableClickPropagation(d);
      d.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-jour-trek]');
        if (b) choisirJourParcours(+b.getAttribute('data-jour-trek'));
      });
      return d;
    };
    return c;
  }
  function choisirJourParcours(jour) {
    jourParcours = jour;
    if (legendeParcours) legendeParcours.getContainer().querySelectorAll('[data-jour-trek]').forEach(function (b) { b.setAttribute('aria-pressed', String(+b.getAttribute('data-jour-trek') === jour)); });
    dessinerParcours();
  }
  function zoneParcours(x) {
    return L.latLngBounds([].concat.apply([], x.pas.map(function (p) { return [p.point].concat.apply([p.point], p.traces.map(function (t) { return t.pts; })); })));
  }
  // Les tracés et leur légende n'apparaissent que de près, pour le secteur regardé (et avec les centres d'intérêt affichés)
  function majParcours() {
    if (!carte || !coucheParcours || !parcoursCarte.length) return;
    var choisi = null, mini = Infinity;
    if (carte.getZoom() >= 9 && carte.hasLayer(coucheActivites)) {
      var vue = carte.getBounds(), centre = carte.getCenter();
      parcoursCarte.forEach(function (x) {
        var z = zoneParcours(x), d = centre.distanceTo(z.getCenter());
        if (vue.intersects(z) && d < mini) { mini = d; choisi = x; }
      });
    }
    if (choisi !== secteur) {
      secteur = choisi; jourParcours = 0;
      if (legendeParcours) { legendeParcours.remove(); legendeParcours = null; }
      dessinerParcours();
    }
    if (secteur) { coucheParcours.addTo(carte); if (!legendeParcours) legendeParcours = creerLegendeParcours().addTo(carte); }
    else carte.removeLayer(coucheParcours);
    carte.getContainer().classList.toggle('mode-trek', !!secteur);
  }

  /* Une activité du programme : poignée ≡ pour la glisser, toucher pour lire, changer de jour ou retirer */
  function ligneAct(x, a, jour) {
    var e = x.etape, D = x.total, ko = 'act|' + a.id, cle = clePg(e, a), n, opts;
    var h = '<div class="act-rangee' + (a.jours >= 1 ? ' act-journee' : '') + '" data-act-id="' + esc(a.id) + '">' +
      (modeProches || (jour && a.jours > 1) ? '' : '<button type="button" class="poignee" data-glisser="act" data-cle="' + esc(a.id) + '" aria-label="Déplacer « ' + esc(a.nom) + ' » (glisser, ou flèches haut et bas)">' + ICO_POIGNEE + '</button>') +
      '<details class="act-ligne" data-ouvert="' + esc(ko) + '"' + (ouverts[ko] ? ' open' : '') + '><summary>' +
      '<span class="nom">' + esc(a.nom) + '</span><span class="meta">' + metaAct(e, a) + '</span></summary><div class="act-corps">' +
      (a.description ? '<p class="desc">' + esc(a.description) + '</p>' : (modeProches ? '' : '<p class="desc doux">Pas encore de description.</p>')) + htmlParcours(e, a);
    if (!modeProches) {
      opts = '<option value="0"' + (jour ? '' : ' selected') + '>À placer</option>';
      for (n = 1; n <= D; n++) opts += '<option value="' + n + '"' + (n === jour ? ' selected' : '') + '>J' + n + ' · ' + esc(dJour(x.arrivee + (n - 1) * JOUR)) + '</option>';
      h += '<div class="act-actions"><label class="mini-champ">' + (a.jours > 1 ? 'Commence le' : 'Changer de jour') + '<select data-pg-jour="' + esc(cle) + '">' + opts + '</select></label>' +
        '<button type="button" class="bouton" data-act-off="' + esc(a.id) + '">Retirer</button>' +
        (a.perso ? '<button type="button" class="bouton danger" data-ap-suppr="' + esc(a.id) + '">Supprimer</button>' : '') + '</div>' + modifAct(a);
    }
    return h + '</div></details></div>';
  }
  /* Une idée pas encore retenue : bouton « + » pour l'ajouter au programme */
  function ligneIdee(e, a) {
    var ko = 'act|' + a.id;
    return '<div class="idee"><details class="act-ligne" data-ouvert="' + esc(ko) + '"' + (ouverts[ko] ? ' open' : '') + '><summary>' +
      '<span class="nom">' + esc(a.nom) + '</span><span class="meta"><span class="badge ' + esc(a.statut) + '">' + esc(STATUTS[a.statut] || a.statut) + '</span>' + metaAct(e, a) + '</span></summary>' +
      '<div class="act-corps">' + (a.description ? '<p class="desc">' + esc(a.description) + '</p>' : '<p class="desc doux">Pas encore de description.</p>') + htmlParcours(e, a) +
      (a.perso ? '<div class="act-boutons"><button type="button" class="bouton danger" data-ap-suppr="' + esc(a.id) + '">Supprimer</button></div>' : '') + modifAct(a) + '</div></details>' +
      '<button type="button" class="bouton-ajout" data-act-on="' + esc(a.id) + '" aria-label="Ajouter « ' + esc(a.nom) + ' » au programme">+ Ajouter</button></div>';
  }
  /* « + Activité » dans un jour : une idée de l'étape, ou une nouvelle activité */
  function ajoutDansJour(x, n, idees) {
    var e = x.etape, ko = 'nj|' + e.id + '|' + n;
    return '<details class="jour-ajout" data-ouvert="' + esc(ko) + '"' + (ouverts[ko] ? ' open' : '') + '><summary>+ Activité</summary><div class="jour-ajout-corps">' +
      (idees.length ? '<p class="mini-titre">Une idée pour ' + esc(e.nom) + '</p><div class="puces-idees">' + idees.map(function (a) {
        return '<button type="button" class="puce-idee" data-idee="' + esc(a.id) + '" data-idee-jour="' + n + '">+ ' + esc(a.nom) + (a.jours ? ' <small>' + jours(a.jours) + '</small>' : '') + '</button>';
      }).join('') + '</div><p class="mini-titre">ou une nouvelle</p>' : '') +
      '<div class="mini-form"><input type="text" class="mf-nom" maxlength="60" autocomplete="off" placeholder="Nom : resto, balade, visite…" aria-label="Nom de l\'activité">' +
      '<label class="mini-champ">Durée en jours · 0 = dans la journée<input type="number" class="mf-jours" min="0" max="30" step="1" inputmode="numeric" value="0"></label>' +
      '<div class="rangee">' +
      '<input type="text" class="mf-cout" inputmode="decimal" autocomplete="off" placeholder="€ / pers." aria-label="Coût par personne en euros"></div>' +
      '<textarea class="mf-desc" rows="2" maxlength="1000" placeholder="Description (facultatif) : horaires, adresse, conseils…" aria-label="Description de l\'activité"></textarea>' +
      '<button type="button" class="bouton plein" data-creer-jour="' + n + '" data-etape="' + esc(e.id) + '">Ajouter au J' + n + '</button></div></div></details>';
  }

  /* Onglet « Programme » : durée, jours (J1, J2…) avec leurs activités, rab, puis les idées à ajouter */
  function panneauProgramme(x) {
    var e = x.etape, D = x.total, P = programme(e, D), base = joursBase(e), html = '';
    var aPlacer = P.libres.filter(activiteChoisie);
    var idees = (e.activites || []).filter(function (a) { return !activiteChoisie(a); })
      .sort(function (a, b) { return (ORDRE_STATUT[a.statut] || 0) - (ORDRE_STATUT[b.statut] || 0); });
    var libres = P.couvert.filter(function (c) { return !c; }).length;

    if (!modeProches) {
      html += '<div class="duree-tuiles">' +
        '<div class="tuile t-place"><span class="t-lab">Sur place</span><span class="t-val">' + D + '<small> j</small></span>' +
        '<span class="t-sous">' + (D - libres) + ' avec activités · ' + libres + ' libre' + (libres > 1 ? 's' : '') + '</span></div>' +
        '<div class="tuile t-rab"><span class="t-lab">Rab après</span><span class="t-val">' + x.rab + '<small> j</small></span>' +
        '<span class="compteur mini"><button type="button" data-rab-moins="' + esc(e.id) + '" aria-label="Un jour de rab en moins après ' + esc(e.nom) + '">−</button>' +
        '<button type="button" data-rab-plus="' + esc(e.id) + '" aria-label="Un jour de rab en plus après ' + esc(e.nom) + '">+</button></span></div>' +
        (x.finSection ? '<div class="tuile t-section"><span class="t-lab">Rab ' + esc(paysDe(e.pays).nom) + '</span><span class="t-val">' + x.margeSection + '<small> j</small></span>' +
          '<span class="compteur mini"><button type="button" data-marge-moins="' + esc(e.pays) + '" aria-label="Un jour de rab de fin de section en moins">−</button>' +
          '<button type="button" data-marge-plus="' + esc(e.pays) + '" aria-label="Un jour de rab de fin de section en plus">+</button></span></div>' : '') +
        '</div><p class="duree-total">Départ de ' + esc(e.nom) + ' le <b>' + esc(dJour(x.finMarge || x.depart)) + '</b>' +
        (x.finSection ? ' · le rab ' + esc(paysDe(e.pays).nom) + ' clôt la section' : '') + '</p>';
    }

    if (aPlacer.length && !modeProches) {
      html += '<div class="a-placer"><p class="a-placer-titre">📌 À placer (' + aPlacer.length + ')</p>' +
        '<p class="petit" style="margin:0 0 6px">Maintenez ≡ puis glissez-les dans un jour, ou touchez-les pour choisir le jour.</p>' +
        '<div class="zone-acts">' + aPlacer.map(function (a) { return ligneAct(x, a, 0); }).join('') + '</div></div>';
    }

    html += '<div class="jours-liste" data-etape="' + esc(e.id) + '" data-arrivee="' + x.arrivee + '">';
    P.blocs.forEach(function (b) {
      var n = b.debut - 1, fin = n + b.nb - 1, acts = '', vide = !P.couvert[n];
      var nom = 'J' + b.debut + (b.nb > 1 ? '–J' + (fin + 1) : '');
      var date = dJour(x.arrivee + n * JOUR) + (b.nb > 1 ? ' → ' + dJour(x.arrivee + fin * JOUR) : '');
      for (var k = n; k <= fin; k++) acts += P.jours[k].filter(activiteChoisie).map(function (a) { vide = false; return ligneAct(x, a, k + 1); }).join('');
      html += '<div class="jour-carte' + (vide ? ' jour-libre' : '') + '" data-jour="' + b.debut + '" data-nb="' + b.nb + '"><div class="jour-tete">' +
        '<span class="jour-num">' + nom + '</span><span class="jour-date">' + esc(date) + '</span>' +
        '<span class="jour-etat">' + (vide ? 'Journée libre' : (b.nb > 1 ? jours(b.nb) : '')) + '</span>' +
        (modeProches ? '' : (vide && base > 0 ? '<button type="button" class="icone-bouton" data-jour-suppr="' + b.debut + '" data-etape="' + esc(e.id) + '" aria-label="Supprimer le jour J' + b.debut + '">' + ICO_POUBELLE + '</button>' : '') +
          '<button type="button" class="poignee" data-glisser="jour" data-cle="' + b.debut + '" aria-label="Déplacer ' + (b.nb > 1 ? 'les jours ' : 'le jour ') + nom + ' avec les activités (glisser, ou flèches haut et bas)">' + ICO_POIGNEE + '</button>') +
        '</div><div class="zone-acts">' + acts + '</div>' +
        (modeProches ? '' : ajoutDansJour(x, b.debut, idees)) + '</div>';
    });
    html += '</div>';
    if (!modeProches) html += '<button type="button" class="ajout-jour" data-jour-ajout="' + esc(e.id) + '">+ Ajouter un jour<span>J' + (D + 1) + ' · ' + esc(dJour(x.depart)) + '</span></button>';
    if (x.marge) {
      html += '<div class="jour-rab"><span class="jour-num">⏳</span><span><b>' + jours(x.marge) + ' de rab</b> · ' + esc(dJour(x.depart)) + ' → ' + esc(dJour(x.finMarge)) +
        '<br><span class="petit doux">' + esc(detailMarge(x)) + '</span></span></div>';
    }

    if (!modeProches && idees.length) {
      html += '<div class="idees-bloc"><h3>💡 Idées pour ' + esc(e.nom) + ' <span class="petit doux">(' + idees.length + ')</span></h3>' +
        '<p class="petit doux" style="margin:-4px 0 6px">« + Ajouter » les met à la fin du séjour ; pour un jour précis, utilisez « + Activité » dans ce jour.</p>' +
        '<div class="idees">' + idees.map(function (a) { return ligneIdee(e, a); }).join('') + '</div></div>';
    }
    return html;
  }

  /* « Modifier » dans le détail d'une activité : son nom et sa description */
  function modifAct(a) {
    var ko = 'modif|' + a.id;
    return '<details class="act-modif" data-ouvert="' + esc(ko) + '"' + (ouverts[ko] ? ' open' : '') + '><summary>✏️ Modifier le nom, la durée, le prix et la description</summary>' +
      '<div class="mini-form" data-modif="' + esc(a.id) + '">' +
      '<input type="text" class="ma-nom" maxlength="60" autocomplete="off" value="' + esc(a.nom) + '" aria-label="Nom de l\'activité">' +
      '<label class="mini-champ">Durée en jours · 0 = dans la journée<input type="number" class="ma-jours" min="0" max="30" step="1" inputmode="numeric" value="' + (a.jours || 0) + '"></label>' +
      '<label class="mini-champ">Prix par personne (€) · « 30 » ou « 20-40 », vide = gratuit<input type="text" class="ma-cout" inputmode="decimal" autocomplete="off" placeholder="Gratuit" value="' + esc(texteCout(a.cout)) + '"></label>' +
      '<textarea class="ma-desc" rows="4" maxlength="1000" placeholder="Horaires, adresse, conseils, liens…" aria-label="Description">' + esc(a.description || '') + '</textarea>' +
      '<div class="act-boutons" style="margin-top:0"><button type="button" class="bouton plein" data-act-sauver="' + esc(a.id) + '">Enregistrer</button>' +
      (a.modifiee ? '<button type="button" class="bouton" data-act-retablir="' + esc(a.id) + '">Rétablir l\'original</button>' : '') + '</div></div></details>';
  }
  // Prix d'une activité : [min, max] ↔ « 30 » ou « 20-40 »
  function texteCout(c) { return c ? (c[0] === c[1] ? String(c[0]) : c[0] + '-' + c[1]) : ''; }
  function lireCout(t) {
    t = String(t || '').replace(/€/g, '').replace(/\s/g, '').replace(/,/g, '.');
    if (!t || t === '0') return null;
    var m = t.match(/^(\d+(?:\.\d+)?)(?:(?:-|à|a)(\d+(?:\.\d+)?))?$/i);
    if (!m) return false;
    var a = +m[1], b = m[2] ? +m[2] : a;
    return [Math.min(a, b), Math.max(a, b)];
  }
  function lireDuree(t) { return Math.max(0, Math.min(30, parseInt(t, 10) || 0)); }
  function sauverModifAct(id, bouton) {
    var f = bouton.closest('[data-modif]'), nom = (f.querySelector('.ma-nom').value || '').trim().slice(0, 60);
    var desc = (f.querySelector('.ma-desc').value || '').trim().slice(0, 1000);
    if (!nom) { toast('Le nom ne peut pas être vide'); f.querySelector('.ma-nom').focus(); return; }
    var cout = lireCout(f.querySelector('.ma-cout').value);
    if (cout === false) { toast('Prix non compris : écrivez 30 ou 20-40'); f.querySelector('.ma-cout').focus(); return; }
    var j = lireDuree(f.querySelector('.ma-jours').value);
    var p = activitesPerso.filter(function (x) { return x.id === id; })[0];
    var r = activiteParId(id), o = !p && r && (r.e._orig.activites.filter(function (x) { return x.id === id; })[0]);
    if (!p && !o) return;
    changerDuree(id, function () {
      if (p) { p.nom = nom; p.description = desc; p.cout = cout; p.jours = j; ecrire(CLES4.perso, activitesPerso); return; }
      var m = {};
      if (nom !== o.nom) m.nom = nom;
      if (desc !== (o.description || '')) m.description = desc;
      if (JSON.stringify(cout) !== JSON.stringify(o.cout || null)) m.cout = cout;
      if (j !== (o.jours || 0)) m.jours = j;
      if (Object.keys(m).length) activitesEdit[id] = m; else delete activitesEdit[id];
      ecrire(CLES4.act, activitesEdit);
    });
    delete ouverts['modif|' + id];
    injecter(); rafraichir(); toast('Activité modifiée ✓');
  }

  // « Ajouter au J… » d'un jour : crée l'activité et la place dans ce jour
  function creerDansJour(eid, n, bouton) {
    var f = bouton.closest('.mini-form'), champNom = f.querySelector('.mf-nom');
    var nom = (champNom.value || '').trim().slice(0, 60);
    if (!nom) { toast('Donnez un nom à l\'activité'); champNom.focus(); return; }
    var c = lireCout(f.querySelector('.mf-cout').value), j = lireDuree(f.querySelector('.mf-jours').value), id = 'ap-' + Date.now();
    var desc = (f.querySelector('.mf-desc').value || '').trim().slice(0, 1000);
    activitesPerso.push({ id: id, etape: eid, nom: nom, jours: j, cout: c || null, statut: 'prevu', description: desc });
    plan.activites[id] = false; // pas encore au programme : mettreDansJour l'y met, au bon jour
    ecrire(CLES4.perso, activitesPerso);
    delete ouverts['nj|' + eid + '|' + n];
    injecter();
    var r = activiteParId(id), cible = r ? mettreDansJour(r.e, r.a, n) : n;
    rafraichir();
    toast('« ' + nom + ' » ajoutée au J' + cible + (j >= 1 && cible !== n ? ' (nouveau jour, la suite recule)' : ''));
  }
  function ideeDansJour(id, n) {
    var r = activiteParId(id);
    if (!r) return;
    var Davant = joursTotal(r.e);
    delete ouverts['nj|' + r.e.id + '|' + n];
    var cible = mettreDansJour(r.e, r.a, n);
    rafraichir();
    toast('« ' + r.a.nom + ' » au J' + cible + (joursTotal(r.e) > Davant ? ' · +' + jours(joursTotal(r.e) - Davant) + ', la suite recule' : ''));
  }

  /* ---------- Glisser-déposer dans le programme (poignée ≡) ----------
     Jours : on change leur ordre, leurs activités suivent. Activités : on les range dans un autre jour ou à un autre rang. */
  var glisse = null;
  function lireOrdre(liste) {
    var fiche = liste.closest('.fiche-contenu');
    var ordre = Array.prototype.map.call(liste.querySelectorAll('.jour-carte[data-jour]'), function (c) {
      return { ancien: +c.getAttribute('data-jour'), acts: Array.prototype.map.call(c.querySelectorAll('.zone-acts > .act-rangee'), function (r) { return r.getAttribute('data-act-id'); }) };
    });
    var aPlacer = Array.prototype.map.call(fiche.querySelectorAll('.a-placer .zone-acts > .act-rangee'), function (r) { return r.getAttribute('data-act-id'); });
    return { ordre: ordre, aPlacer: aPlacer };
  }
  // Numéros et dates des jours mis à jour pendant qu'on glisse
  function renumeroterEcran(liste) {
    var arr = +liste.getAttribute('data-arrivee');
    var i = 0;
    liste.querySelectorAll('.jour-carte[data-jour]').forEach(function (c) {
      var nb = +c.getAttribute('data-nb') || 1, fin = i + nb - 1;
      c.querySelector('.jour-num').textContent = 'J' + (i + 1) + (nb > 1 ? '–J' + (fin + 1) : '');
      c.querySelector('.jour-date').textContent = dJour(arr + i * JOUR) + (nb > 1 ? ' → ' + dJour(arr + fin * JOUR) : '');
      var vide = nb === 1 && !c.querySelector('.zone-acts > .act-rangee');
      c.classList.toggle('jour-libre', vide);
      c.querySelector('.jour-etat').textContent = vide ? 'Journée libre' : (nb > 1 ? jours(nb) : '');
      i += nb;
    });
  }
  function validerOrdre(liste, focusSel) {
    var e = donnees.etapes.filter(function (y) { return y.id === liste.getAttribute('data-etape'); })[0];
    if (!e) return;
    var o = lireOrdre(liste);
    appliquerOrdre(e, o.ordre, o.aPlacer);
    rafraichir();
    if (focusSel) refocus(focusSel);
  }
  function placerGlisse(y) {
    var g = glisse, el = g.el, avant = null, i, s, r;
    if (g.type === 'jour') {
      var freres = Array.prototype.filter.call(g.liste.querySelectorAll('.jour-carte[data-jour]'), function (c) { return c !== el; });
      for (i = 0; i < freres.length; i++) { r = freres[i].getBoundingClientRect(); if (y < r.top + r.height / 2) { avant = freres[i]; break; } }
      if (avant) { if (el.nextSibling !== avant) g.liste.insertBefore(el, avant); }
      else if (freres.length && freres[freres.length - 1].nextSibling !== el) g.liste.insertBefore(el, freres[freres.length - 1].nextSibling);
    } else {
      // le jour (ou la zone « À placer ») sous le doigt
      var zone = null;
      g.fiche.querySelectorAll('.jour-carte[data-jour], .a-placer').forEach(function (c) {
        r = c.getBoundingClientRect();
        if (y >= r.top && y <= r.bottom) zone = c.querySelector('.zone-acts');
      });
      if (!zone) zone = el.parentNode;
      var rangs = Array.prototype.filter.call(zone.querySelectorAll(':scope > .act-rangee'), function (c) { return c !== el; });
      for (i = 0; i < rangs.length; i++) { r = rangs[i].getBoundingClientRect(); if (y < r.top + r.height / 2) { avant = rangs[i]; break; } }
      if (avant) { if (el.nextSibling !== avant) zone.insertBefore(el, avant); }
      else if (el.parentNode !== zone || el.nextSibling) zone.appendChild(el);
    }
    renumeroterEcran(g.liste);
    // l'élément suit le doigt
    el.style.transform = '';
    s = el.getBoundingClientRect().top;
    el.style.transform = 'translateY(' + (y - g.decalage - s) + 'px)';
  }
  function finGlisse(annule) {
    var g = glisse;
    if (!g) return;
    glisse = null;
    clearInterval(g.minuterie);
    g.el.classList.remove('en-glisse');
    g.el.style.transform = '';
    g.fiche.classList.remove('glisse-en-cours');
    if (annule || !g.bouge) { if (g.bouge) rafraichir(); return; }
    validerOrdre(g.liste);
    toast(g.type === 'jour' ? 'Jours réorganisés' : 'Activité déplacée');
  }
  var APPUI_MS = 350; // au doigt, il faut maintenir la poignée avant de déplacer : un défilement ne bouge rien
  function brancherGlisser() {
    var d = $('#fiche'), attente = null;
    function oublierAppui() { if (attente) { clearTimeout(attente.delai); attente = null; } }
    function commencer(h, pointeur, y) {
      var type = h.getAttribute('data-glisser'), el = h.closest(type === 'jour' ? '.jour-carte' : '.act-rangee');
      if (!el || !el.isConnected) return false;
      try { h.setPointerCapture(pointeur); } catch (err) { /* ignoré */ }
      glisse = { type: type, el: el, poignee: h, fiche: d.querySelector('.fiche-contenu'), liste: d.querySelector('.jours-liste'), y0: y,
        decalage: y - el.getBoundingClientRect().top, y: y, bouge: false, vitesse: 0 };
      glisse.minuterie = setInterval(function () {
        if (glisse && glisse.bouge && glisse.vitesse) { d.scrollTop += glisse.vitesse; placerGlisse(glisse.y); }
      }, 16);
      return true;
    }
    d.addEventListener('pointerdown', function (ev) {
      var h = ev.target.closest && ev.target.closest('[data-glisser]');
      if (!h || modeProches || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
      if (ev.pointerType === 'mouse') { ev.preventDefault(); commencer(h, ev.pointerId, ev.clientY); return; }
      oublierAppui();
      var id = ev.pointerId, y = ev.clientY;
      attente = { id: id, x: ev.clientX, y: y, delai: setTimeout(function () {
        attente = null;
        if (!commencer(h, id, y)) return;
        glisse.el.classList.add('en-glisse'); // on voit que l'élément est « pris »
        if (navigator.vibrate) navigator.vibrate(20);
      }, APPUI_MS) };
    });
    // Le doigt a bougé avant la fin du délai : c'est un défilement
    d.addEventListener('pointermove', function (ev) {
      if (attente && ev.pointerId === attente.id && Math.hypot(ev.clientX - attente.x, ev.clientY - attente.y) > 8) oublierAppui();
    });
    // Une fois l'élément pris, la page ne défile plus sous le doigt
    d.addEventListener('touchmove', function (ev) { if (glisse && ev.cancelable) ev.preventDefault(); }, { passive: false });
    d.addEventListener('contextmenu', function (ev) { if (ev.target.closest && ev.target.closest('[data-glisser]')) ev.preventDefault(); });
    d.addEventListener('pointerup', oublierAppui);
    d.addEventListener('pointercancel', oublierAppui);
    d.addEventListener('scroll', oublierAppui);
    d.addEventListener('pointermove', function (ev) {
      var g = glisse;
      if (!g) return;
      g.y = ev.clientY;
      if (!g.bouge) {
        if (Math.abs(ev.clientY - g.y0) < 4) return;
        g.bouge = true;
        g.el.classList.add('en-glisse');
        g.fiche.classList.add('glisse-en-cours');
        // on referme les volets ouverts pour que ça glisse proprement
        g.fiche.querySelectorAll('.jours-liste details[open]').forEach(function (x) { x.open = false; });
      }
      var r = d.getBoundingClientRect(), haut = d.querySelector('.fiche-haut').getBoundingClientRect().bottom;
      g.vitesse = ev.clientY < haut + 50 ? -10 : (ev.clientY > r.bottom - 60 ? 10 : 0);
      placerGlisse(ev.clientY);
    });
    d.addEventListener('pointerup', function () { finGlisse(false); });
    d.addEventListener('pointercancel', function () { finGlisse(true); });
    // Au clavier : flèches haut / bas sur la poignée
    d.addEventListener('keydown', function (ev) {
      var h = ev.target;
      if (!h.hasAttribute || !h.hasAttribute('data-glisser') || (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown')) return;
      ev.preventDefault();
      var haut = ev.key === 'ArrowUp', type = h.getAttribute('data-glisser'), liste = d.querySelector('.jours-liste'), el, frere;
      if (type === 'jour') {
        el = h.closest('.jour-carte');
        frere = haut ? el.previousElementSibling : el.nextElementSibling;
        if (!frere) return;
        liste.insertBefore(el, haut ? frere : frere.nextSibling);
        var pos = 1;
        for (var av = el.previousElementSibling; av; av = av.previousElementSibling) pos += +av.getAttribute('data-nb') || 1;
        validerOrdre(liste, '[data-glisser="jour"][data-cle="' + pos + '"]');
      } else {
        el = h.closest('.act-rangee');
        frere = haut ? el.previousElementSibling : el.nextElementSibling;
        if (frere) el.parentNode.insertBefore(el, haut ? frere : frere.nextSibling);
        else {
          // passe au jour d'avant / d'après
          var cartes = Array.prototype.slice.call(liste.querySelectorAll('.jour-carte[data-jour]')), c = el.closest('.jour-carte'), k = cartes.indexOf(c);
          var cible = c ? cartes[k + (haut ? -1 : 1)] : (haut ? null : cartes[0]);
          if (!cible) return;
          var z = cible.querySelector('.zone-acts');
          if (haut) z.appendChild(el); else z.insertBefore(el, z.firstChild);
        }
        validerOrdre(liste, '[data-glisser="act"][data-cle="' + h.getAttribute('data-cle') + '"]');
      }
    });
  }
  function formulaireEtape(e) {
    var ed = etapesEdit[e.id] || {};
    return '<h3>Nom et notes de l\'étape</h3>' +
      '<label class="champ">Nom<input type="text" data-ee="nom" data-ee-id="' + esc(e.id) + '" value="' + esc(e.nom) + '" maxlength="60" autocomplete="off"></label>' +
      '<label class="champ" style="margin-top:8px">Notes<textarea data-ee="notes" data-ee-id="' + esc(e.id) + '" rows="4">' + esc(e.notes || '') + '</textarea></label>' +
      '<p class="petit doux" style="margin:4px 0 0">La durée, les activités et les jours de rab se règlent dans l\'onglet Programme.</p>' +
      (ed.nom || typeof ed.notes === 'string' ? '<div class="boutons"><button type="button" class="bouton" data-ee-reset="' + esc(e.id) + '">Rétablir le texte d\'origine</button></div>' : '');
  }
  function supprimerActivite(id) {
    var i = -1; activitesPerso.forEach(function (p, n) { if (p.id === id) i = n; });
    if (i < 0) return;
    if (!confirm('Supprimer « ' + activitesPerso[i].nom + ' » ?')) return;
    var eid = activitesPerso[i].etape, r = activiteParId(id);
    if (r) deretenir(r.e, r.a);
    activitesPerso.splice(i, 1);
    delete plan.activites[id]; delete prog[eid + '|' + id];
    ecrire(CLES4.perso, activitesPerso); ecrire(CLES4.prog, prog); sauverPlan();
    injecter(); rafraichir();
  }
    function modifierEtape(eid, champ, valeur) {
    var e = donnees.etapes.filter(function (y) { return y.id === eid; })[0];
    if (!e) return;
    var ed = etapesEdit[eid] || (etapesEdit[eid] = {});
    valeur = champ === 'nom' ? valeur.trim().slice(0, 60) : valeur.slice(0, 2000);
    if (valeur === (e._orig ? e._orig[champ] : e[champ]) || (champ === 'nom' && !valeur)) delete ed[champ]; else ed[champ] = valeur;
    if (!Object.keys(ed).length) delete etapesEdit[eid];
    ecrire(CLES4.edit, etapesEdit);
    injecter(); rafraichir();
  }

  /* ---------- Synchronisation entre téléphones (Supabase) ----------
     Chaque réglage (date de départ, jours, activités, marges, cases cochées) est une entrée
     { v: valeur, t: heure de modification }. Pour chaque entrée, la modification la plus récente gagne.
     On se connecte avec un profil (Marine ou Guilhem) et un code PIN. Le PIN de départ est 0000 :
     il doit être changé à la première connexion. Sans connexion, l'appli reste utilisable sur ce téléphone seul. */
  var SYNC_BASE = 'https://fojkfobtzuihxpgndshl.supabase.co/rest/v1/rpc/';
  var SYNC_CLE = 'sb_publishable_btu390IQcnJaJMPiiUCBSw_w3mYZPk4';
  var CLE_SYNC = 'voyage-sync-v2';
  var PROFILS = ['Marine', 'Guilhem', 'Invité'];
  var GROUPES = { j: 'jours', a: 'activites', m: 'marges' };
  var sync = (function () {
    try { var s = JSON.parse(localStorage.getItem(CLE_SYNC)); if (s && typeof s === 'object') return { token: s.token || null, nom: s.nom || null, aChanger: !!s.aChanger, ts: s.ts || {}, pousse: typeof s.pousse === 'number' ? s.pousse : -1 }; } catch (e) { /* ignoré */ }
    return { token: null, nom: null, aChanger: false, ts: {}, pousse: -1 };
  })();
  var precedent = null, syncEnCours = false, syncRejouer = false, minuterieSync = null;

  function sauverSync() { try { localStorage.setItem(CLE_SYNC, JSON.stringify(sync)); } catch (e) { /* ignoré */ } }

  /* Ce qui est synchronisé : chaque « magasin » se découpe en entrées (une par clé ou par élément de liste).
     p = préfixe de l'entrée ; une entrée = { v: valeur, t: heure de modification } ; v = null veut dire « supprimé ». */
  var CLE_SNAP = 'voyage-sync-snap-v1';
  function brut(cle, v) { try { localStorage.setItem(cle, JSON.stringify(v)); } catch (e) { /* ignoré */ } }
  function stable(v) {
    if (v === undefined) return 'u';
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + stable(v[k]); }).join(',') + '}';
  }
  // magasin « dictionnaire » : une entrée par clé (obj = fonction qui renvoie le dictionnaire, tout = ce qu'on enregistre)
  function dico(p, obj, cle, tout) {
    return {
      p: p,
      lire: function () { var o = obj() || {}, r = {}; Object.keys(o).forEach(function (k) { r[k] = o[k]; }); return r; },
      ecrire: function (k, v) { var o = obj(); if (!o) return; if (v == null) delete o[k]; else o[k] = v; },
      sauver: function () { brut(cle, tout()); }
    };
  }
  // magasin « liste » : une entrée par élément, repéré par son id
  function liste(p, arr, cle, tout) {
    return {
      p: p,
      lire: function () { var r = {}; (arr() || []).forEach(function (x) { if (x && x.id != null) r[String(x.id)] = x; }); return r; },
      ecrire: function (id, v) {
        var a = arr(); if (!a) return;
        var i = -1; a.forEach(function (x, n) { if (x && String(x.id) === id) i = n; });
        if (v == null) { if (i >= 0) a.splice(i, 1); } else if (i >= 0) a[i] = v; else a.push(v);
      },
      sauver: function () { brut(cle, tout ? tout() : arr()); }
    };
  }
  // magasin « valeur seule »
  function seul(p, get, set) {
    return {
      p: p, seul: true,
      lire: function () { var v = get(); return v == null ? {} : { '': v }; },
      ecrire: function (k, v) { set(v == null ? null : v); },
      sauver: function () { /* set enregistre déjà */ }
    };
  }
  var MAGASINS = [
    seul('debut', function () { return plan.debut; }, function (v) { plan.debut = v || null; brut(CLE_PLAN, plan); }),
    dico('j', function () { return plan.jours; }, CLE_PLAN, function () { return plan; }),
    dico('pg', function () { return prog; }, CLES4.prog, function () { return prog; }),
    liste('ap', function () { return activitesPerso; }, CLES4.perso),
    dico('ee', function () { return etapesEdit; }, CLES4.edit, function () { return etapesEdit; }),
    dico('ae', function () { return activitesEdit; }, CLES4.act, function () { return activitesEdit; }),
    dico('a', function () { return plan.activites; }, CLE_PLAN, function () { return plan; }),
    dico('m', function () { return plan.marges; }, CLE_PLAN, function () { return plan; }),
    dico('f', function () { return faits; }, CLE_FAIT, function () { return faits; }),
    liste('dep', function () { return depenses; }, CLES.depenses),
    dico('tm', function () { return taux.manuel; }, CLES.taux, function () { return taux; }),
    dico('bc', function () { return bagages.coches; }, CLES.bagages, function () { return bagages; }),
    liste('bp', function () { return bagages.perso; }, CLES.bagages, function () { return bagages; }),
    dico('jo', function () { return journal; }, CLES.journal, function () { return journal; }),
    dico('no', function () { return notesPerso; }, CLES.notes, function () { return notesPerso; }),
    dico('he', function () { return hebs; }, CLES2.heb, function () { return hebs; }),
    liste('sc', function () { return scenarios; }, CLES2.scenarios),
    dico('de', function () { return decisions; }, CLES2.decisions, function () { return decisions; }),
    dico('qn', function () { return qui.noms; }, CLES2.qui, function () { return qui; }),
    dico('qt', function () { return qui.taches; }, CLES2.qui, function () { return qui; }),
    liste('ur', function () { return urgence; }, CLES2.urgence),
    dico('fx', function () { return fixes; }, CLES3.fixes, function () { return fixes; }),
    seul('doc', function () { return docLogistique(); }, function (v) { poserDoc(v); }),
    seul('bu', function () { return lire(CLES3.cible, null); }, function (v) {
      try { if (v == null) localStorage.removeItem(CLES3.cible); else localStorage.setItem(CLES3.cible, JSON.stringify(v)); } catch (e) { /* ignoré */ }
    })
  ];
  function cleEntree(m, k) { return m.seul ? m.p : m.p + ':' + k; }
  function aplatir() {
    var o = {};
    MAGASINS.forEach(function (m) {
      var l = m.lire();
      Object.keys(l).forEach(function (k) { o[cleEntree(m, k)] = l[k]; });
    });
    return o;
  }
  function empreintes(cur) {
    var o = {};
    Object.keys(cur).forEach(function (k) { o[k] = stable(cur[k]); });
    return o;
  }
  function sauverSnap() { brut(CLE_SNAP, precedent); }

  function marquerModifs() {
    if (!precedent) return;
    var maintenant = Date.now(), cur = empreintes(aplatir());
    Object.keys(cur).forEach(function (k) { if (precedent[k] !== cur[k]) sync.ts[k] = maintenant; });
    Object.keys(precedent).forEach(function (k) { if (!(k in cur)) sync.ts[k] = maintenant; });
    precedent = cur;
    sauverSync(); sauverSnap();
  }

  // Entrées à envoyer : celles modifiées depuis le dernier envoi réussi (ou tout, la toute première fois)
  function entreesSync() {
    if (sync.nom === 'Invité') return {}; // invité : lecture seule, rien n'est envoyé
    var cur = aplatir(), o = {}, depuis = typeof sync.pousse === 'number' ? sync.pousse : -1;
    Object.keys(sync.ts).forEach(function (k) {
      if (sync.ts[k] >= depuis) o[k] = { v: k in cur ? cur[k] : null, t: sync.ts[k] };
    });
    if (depuis < 0) Object.keys(cur).forEach(function (k) { if (!(k in o)) o[k] = { v: cur[k], t: 0 }; });
    return o;
  }

  var rendreApres = false;
  function rendreApresSync() {
    var a = document.activeElement;
    // On ne redessine pas pendant que quelqu'un tape : on attend qu'il ait fini
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) { rendreApres = true; return; }
    rendreApres = false;
    try { rafraichir(); majPastille(); } catch (e) { /* ignoré */ }
  }
  document.addEventListener('focusout', function () { if (rendreApres) setTimeout(rendreApresSync, 150); });

  function appliquerSync(distant) {
    var change = false, touches = {}, cur = aplatir();
    Object.keys(distant || {}).forEach(function (k) {
      var r = distant[k];
      if (!r || typeof r.t !== 'number' || r.t <= (sync.ts[k] || 0)) return;
      var i = k.indexOf(':'), p = i < 0 ? k : k.slice(0, i), sub = i < 0 ? '' : k.slice(i + 1);
      var m = MAGASINS.filter(function (x) { return x.p === p; })[0];
      if (!m) return;
      var local = k in cur ? stable(cur[k]) : null, dist = r.v == null ? null : stable(r.v);
      if (local !== dist) { m.ecrire(sub, r.v == null ? null : r.v); touches[p] = m; change = true; }
      sync.ts[k] = r.t;
    });
    Object.keys(touches).forEach(function (p) { touches[p].sauver(); });
    if (change && donnees) injecter();
    precedent = empreintes(aplatir());
    sauverSync(); sauverSnap();
    if (change && donnees) rendreApresSync();
  }

  function appelSync(fonction, corps) {
    return fetch(SYNC_BASE + fonction, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SYNC_CLE },
      body: JSON.stringify(corps)
    }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.status === 204 ? null : r.json(); });
  }

  function deconnecter() {
    var etaitInvite = sync.nom === 'Invité';
    sync.token = null; sync.nom = null; sync.aChanger = false;
    sauverSync();
    if (etaitInvite) { try { localStorage.removeItem(CLE_SNAP); } catch (e) { /* ignoré */ } location.hash = '#accueil'; location.reload(); return; }
    if (donnees) rendrePlus();
  }

  function synchroniser() {
    if (!sync.token || sync.aChanger || navigator.onLine === false) return;
    if (syncEnCours) { syncRejouer = true; return; }
    syncEnCours = true;
    var debutEnvoi = Date.now();
    appelSync('sync_voyage', { p_token: sync.token, p_patch: entreesSync() })
      .then(function (rep) {
        if (rep && rep.ok) { sync.pousse = debutEnvoi; appliquerSync(rep.donnees); }
        else if (rep && rep.erreur === 'session') { deconnecter(); toast('Session expirée : reconnectez-vous'); ouvrirConnexion(); }
        else if (rep && rep.erreur === 'pin') { sync.aChanger = true; sauverSync(); ouvrirConnexion(); }
      })
      .catch(function () { /* hors ligne : on réessaiera */ })
      .then(function () {
        syncEnCours = false;
        if (syncRejouer) { syncRejouer = false; synchroniser(); }
      });
  }

  function apresSauvegarde() {
    if (!sync || !precedent) return;
    marquerModifs();
    if (!sync.token) return;
    clearTimeout(minuterieSync);
    minuterieSync = setTimeout(synchroniser, 400);
  }

  /* Fenêtre de connexion : choix du profil + PIN, puis changement du PIN la première fois */
  var connexionIgnoree = false;
  function ouvrirConnexion() {
    var d = $('#connexion');
    if (!d) return;
    rendreConnexion();
    if (!d.open) { try { d.showModal(); } catch (e) { d.setAttribute('open', ''); } }
  }
  function fermerConnexion() { var d = $('#connexion'); if (d && d.open) d.close(); }
  function rendreConnexion(msg, profil) {
    var c = $('#connexion-contenu');
    if (!c) return;
    var erreur = msg ? '<p class="msg-erreur" role="alert">' + esc(msg) + '</p>' : '';
    if (sync.token && sync.aChanger) {
      c.innerHTML = '<h2>Nouveau code PIN</h2>' +
        '<p class="doux petit">Bonjour ' + esc(sync.nom) + ' ! Choisissez un code PIN à 4 chiffres (pas 0000). Vous l\'utiliserez pour vous reconnecter.</p>' +
        '<label class="champ">Nouveau PIN<input id="pin-nouveau" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="new-password"></label>' +
        '<label class="champ">Répétez le PIN<input id="pin-repete" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="new-password"></label>' +
        erreur + '<div class="ligne boutons-form"><button type="button" class="bouton plein" data-sync="valider-pin">Enregistrer</button></div>';
      return;
    }
    var choix = profil || PROFILS[0];
    c.innerHTML = '<h2>Synchroniser nos téléphones</h2>' +
      '<p class="doux petit">Connectez-vous pour partager dates, activités et cases cochées. Premier code PIN : 0000, à changer ensuite. « Invité » : suivre le voyage en lecture seule.</p>' +
      '<div class="profils" role="group" aria-label="Profil">' + PROFILS.map(function (n) {
        return '<button type="button" class="puce" aria-pressed="' + (n === choix) + '" data-sync="profil" data-nom="' + esc(n) + '">' + esc(n) + '</button>';
      }).join('') + '</div>' +
      '<label class="champ">Code PIN<input id="pin-saisie" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="current-password" data-nom="' + esc(choix) + '"></label>' +
      erreur + '<div class="ligne boutons-form"><button type="button" class="bouton plein" data-sync="connexion">Se connecter</button>' +
      '<button type="button" class="bouton-lien" data-sync="plus-tard">Plus tard</button></div>';
  }
  function actionSync(a, el) {
    if (a === 'profil') { rendreConnexion(null, el.getAttribute('data-nom')); return; }
    if (a === 'plus-tard') { connexionIgnoree = true; fermerConnexion(); return; }
    if (a === 'ouvrir') { connexionIgnoree = false; ouvrirConnexion(); return; }
    if (a === 'deconnexion') {
      var t = sync.token;
      if (t) appelSync('voyage_deconnexion', { p_token: t }).catch(function () { /* ignoré */ });
      deconnecter(); toast('Déconnecté : plus de synchronisation sur ce téléphone');
      return;
    }
    if (a === 'connexion') {
      var pin = $('#pin-saisie').value, nom = $('#pin-saisie').getAttribute('data-nom');
      if (!/^[0-9]{4}$/.test(pin)) { rendreConnexion('Le PIN contient 4 chiffres.', nom); return; }
      appelSync('voyage_connexion', { p_nom: nom, p_pin: pin }).then(function (r) {
        if (r && r.ok) {
          sync.token = r.token; sync.nom = r.nom; sync.aChanger = !!r.doit_changer; sync.pousse = -1;
          sauverSync();
          if (sync.aChanger) { rendreConnexion(); return; }
          if (sync.nom === 'Invité') { location.hash = '#proches'; location.reload(); return; }
          fermerConnexion(); toast('Synchronisation activée ✓'); if (donnees) rendrePlus(); synchroniser();
        } else if (r && r.erreur === 'bloque') rendreConnexion('Trop d\'essais. Réessayez dans ' + r.minutes + ' min.', nom);
        else rendreConnexion('PIN incorrect' + (r && typeof r.restant === 'number' ? ' (' + pluriel(r.restant, 'essai') + ' restant' + (r.restant > 1 ? 's' : '') + ')' : '') + '.', nom);
      }).catch(function () { rendreConnexion('Pas de réseau : réessayez plus tard.', nom); });
      return;
    }
    if (a === 'valider-pin') {
      var n1 = $('#pin-nouveau').value, n2 = $('#pin-repete').value;
      if (!/^[0-9]{4}$/.test(n1)) { rendreConnexion('Le PIN contient 4 chiffres.'); return; }
      if (n1 === '0000') { rendreConnexion('Choisissez un PIN différent de 0000.'); return; }
      if (n1 !== n2) { rendreConnexion('Les deux PIN ne sont pas identiques.'); return; }
      appelSync('voyage_changer_pin', { p_token: sync.token, p_nouveau: n1 }).then(function (r) {
        if (r && r.ok) { sync.aChanger = false; sauverSync(); fermerConnexion(); toast('PIN enregistré, synchronisation activée ✓'); if (donnees) rendrePlus(); synchroniser(); }
        else if (r && r.erreur === 'session') { deconnecter(); rendreConnexion('Session expirée, reconnectez-vous.'); }
        else rendreConnexion('PIN refusé : 4 chiffres, différent de 0000.');
      }).catch(function () { rendreConnexion('Pas de réseau : réessayez plus tard.'); });
    }
  }

  function demarrerSync() {
    var snap = null;
    try { snap = JSON.parse(localStorage.getItem(CLE_SNAP)); } catch (e) { /* ignoré */ }
    precedent = snap && typeof snap === 'object' ? snap : empreintes(aplatir());
    marquerModifs(); // repère aussi ce qui a changé hors de l'appli (restauration d'une sauvegarde)
    // Pas connecté, ou PIN encore à changer : on propose la fenêtre de connexion (« Plus tard » la ferme)
    if (!sync.token || sync.aChanger) setTimeout(function () { if (!connexionIgnoree) ouvrirConnexion(); }, 700);
    synchroniser();
    setInterval(function () { if (!document.hidden) synchroniser(); }, 10000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) synchroniser(); });
    window.addEventListener('online', synchroniser);
  }

  /* ---------- Démarrage ---------- */
  function demarrer() {
    demarrerSync();
    evenements();
    fetch('data/voyage.json', { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) {
        donnees = d;
        injecter();
        if (navigator.onLine && !modeProches) ecrire(CLES3.verif, Date.now());
        $('#titre-voyage').textContent = d.voyage.titre;
        afficherVue();
      })
      .catch(function () {
        $('#accueil').innerHTML = '<div class="bloc"><h3>Données introuvables</h3><p>Ouvrez l\'appli une première fois avec du réseau pour l\'enregistrer sur le téléphone.</p></div>';
      });

    // Demander au téléphone de ne pas effacer les données de l'appli quand il manque de place
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () { /* ignoré */ });

    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      // Quand une nouvelle version est publiée, le nouveau service worker prend la main :
      // on recharge une fois pour afficher tout de suite la nouvelle version (sauf à la toute première installation).
      var dejaControle = !!navigator.serviceWorker.controller, recharge = false;
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (!dejaControle || recharge) return;
        recharge = true;
        try { sessionStorage.setItem('voyage-maj', '1'); } catch (e) { /* ignoré */ }
        location.reload();
      });
      navigator.serviceWorker.register('sw.js').then(function (reg) {
        // Vérifier les mises à jour à chaque ouverture et quand l'appli revient au premier plan
        reg.update();
        document.addEventListener('visibilitychange', function () { if (!document.hidden) reg.update(); });
      }).catch(function () { /* ignoré */ });
      try {
        if (sessionStorage.getItem('voyage-maj')) { sessionStorage.removeItem('voyage-maj'); setTimeout(function () { toast('Appli mise à jour ✓'); }, 600); }
      } catch (e) { /* ignoré */ }
    }
  }

  demarrer();
})();
